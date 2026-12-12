"""Prove the lightweight web view preserves old releases and inbox settings."""
from flask import g, session

from pt_ai_square.backend import mongo_api, mongo_store
from pt_ai_square.backend.storage import db
from .test_catalog_performance import seed_catalog, viewer


def test_cards_opt_in_preserves_legacy_response_and_permissions(app):
    seed_catalog(app, 6)
    with app.app_context():
        stored = list(db().tools.find().sort('_id', 1))

    def view(headers):
        with app.test_request_context('/api/bootstrap', headers=headers):
            g.user = viewer()
            session['csrf'] = 'csrf'
            return mongo_api.bootstrap().get_json()

    initial = view({'X-Square-View': 'cards'})
    complete = view({})
    assert initial['cardsOnly'] and not complete['cardsOnly']
    assert len(initial['items']) == len(complete['items']) == 6
    for light, full in zip(initial['items'], complete['items']):
        for field in ('id','name','org','type','active','access','subscribed',
                      'installationIdentity','registrantName','recommendationBadge'):
            assert light[field] == full[field], field
        assert not (light['versions'] or light['comments'] or light['guide'])
        assert bool(full['versions']) == bool(full['comments']) == (full['id'] != 3)
    with app.app_context():
        assert stored == list(db().tools.find().sort('_id', 1))


def test_delayed_release_rechecks_current_access_and_subscription(app):
    seed_catalog(app, 3)
    with app.app_context():
        g.user = viewer('owner')
        database = db()
        ids = ['allowed-a','allowed-b','opt-out','changed','disabled']
        for uid in ids:
            database.users.insert_one({'_id':uid,'enabled':True,'name':uid})
            database.subscriptions.insert_one({'user':uid,'tool':3,'enabled':True})
            database.access.insert_one({'user':uid,'tool':3,'granted':True})
        event = mongo_store.event(ids, 'update', {'type':'tool','id':3}, 'release')
        database.subscriptions.update_one({'user':'opt-out'},{'$set':{'enabled':False}})
        database.access.update_one({'user':'changed'},{'$set':{'granted':False}})
        database.users.update_one({'_id':'disabled'},{'$set':{'enabled':False}})
        mongo_store._deliver_event(event)
        mongo_store._deliver_event(event)
        notices = list(database.notifications.find({'kind':'release'}))
        assert sorted(n['user'] for n in notices) == ['allowed-a','allowed-b']
