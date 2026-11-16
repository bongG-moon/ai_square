"""Real Mongo assertions; runner forces a disposable loopback database."""
from concurrent.futures import ThreadPoolExecutor

from bson import json_util

from pt_ai_square.backend.storage import db
from .test_app_registration_integration import KEY, PATH, signed


def configure(app):
    app.config.update(AX_REGISTRATION_ENABLED=True, AX_REGISTRATION_KEY=KEY,
                      AX_REGISTRATION_COLLECTION='ax_workspace_version_users')


def snapshot(app):
    with app.app_context():
        database = db()
        assert database.name.startswith('ptai_test_')
        return {name: json_util.dumps(list(database[name].find().sort('_id', 1)), sort_keys=True)
                for name in database.list_collection_names()}


def test_real_dry_run_does_not_create_or_change_any_document(app):
    configure(app)
    before = snapshot(app)
    body, headers = signed()
    response = app.test_client().post(PATH, data=body, headers=headers)
    assert response.status_code == 200 and response.json['persisted'] is False
    assert snapshot(app) == before


def test_real_version_deduplication_and_employee_trim(app):
    configure(app)
    client = app.test_client()
    results = []
    for employee, version in [('  123  ', '0.23.45'), ('123', '0.23.45'), ('123', '0.23.46')]:
        body, headers = signed({'schema': 1, 'dryRun': False, 'employeeId': employee,
                                'version': version, 'event': 'initial_install'})
        results.append(client.post(PATH, data=body, headers=headers))
    assert [result.status_code for result in results] == [201, 200, 201]
    assert results[1].json['duplicate'] is True
    with app.app_context():
        rows = list(db().ax_workspace_version_users.find())
    assert len(rows) == 2 and {row['employeeId'] for row in rows} == {'123'}


def test_real_concurrent_repeated_version_is_one_row(app):
    configure(app)

    def submit(_):
        body, headers = signed({'schema': 1, 'dryRun': False, 'employeeId': 'SYNTH',
                                'version': '0.23.45', 'previousVersion': '0.23.44', 'event': 'app_update'})
        return app.test_client().post(PATH, data=body, headers=headers).status_code

    with ThreadPoolExecutor(max_workers=4) as executor:
        statuses = list(executor.map(submit, range(8)))
    assert statuses.count(201) == 1 and statuses.count(200) == 7
    with app.app_context():
        assert db().ax_workspace_version_users.count_documents({}) == 1
