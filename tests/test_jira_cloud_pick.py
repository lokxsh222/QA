from app.jira_oauth_client import pick_jira_cloud_resource

RESOURCES = [
    {"id": "cloud-a", "url": "https://photon.atlassian.net", "name": "Photon"},
    {"id": "cloud-b", "url": "https://photontest.atlassian.net", "name": "Photon Test"},
]


def test_pick_by_cloud_id():
    picked = pick_jira_cloud_resource(RESOURCES, preferred_cloud_id="cloud-b")
    assert picked is not None
    assert picked["id"] == "cloud-b"


def test_pick_by_site_url():
    picked = pick_jira_cloud_resource(RESOURCES, preferred_site_url="https://photontest.atlassian.net")
    assert picked is not None
    assert picked["id"] == "cloud-b"


def test_pick_falls_back_to_first():
    picked = pick_jira_cloud_resource(RESOURCES)
    assert picked is not None
    assert picked["id"] == "cloud-a"
