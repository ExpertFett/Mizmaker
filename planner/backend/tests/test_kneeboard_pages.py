"""services/kneeboard_pages.py: the kneeboard pages a mission already carries."""

from __future__ import annotations

import io
import zipfile

from services.kneeboard_pages import list_kneeboard_pages


def miz(names):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("mission", "mission = {}")
        for n in names:
            z.writestr(n, b"x")
    return buf.getvalue()


class TestList:
    def test_sorts_each_folder_by_file_name_ignoring_case(self):
        got = list_kneeboard_pages(miz([
            "KNEEBOARD/IMAGES/b_comms.png", "KNEEBOARD/IMAGES/A_map.PNG", "KNEEBOARD/IMAGES/10.png", "KNEEBOARD/IMAGES/2.png",
            "KNEEBOARD/FA-18C_hornet/IMAGES/Enfield_1_02_Route.png", "KNEEBOARD/FA-18C_hornet/IMAGES/Enfield_1_01_Flight.png",
            "KNEEBOARD/F-14B/IMAGES/x.jpg",
        ]))
        assert got["shared"] == ["10.png", "2.png", "A_map.PNG", "b_comms.png"]
        assert got["byType"] == {
            "F-14B": ["x.jpg"],
            "FA-18C_hornet": ["Enfield_1_01_Flight.png", "Enfield_1_02_Route.png"],
        }

    def test_ignores_everything_that_is_not_a_kneeboard_image(self):
        got = list_kneeboard_pages(miz([
            "KNEEBOARD/IMAGES/readme.txt", "KNEEBOARD/IMAGES/", "KNEEBOARD/FA-18C_hornet/notes.png",
            "l10n/DEFAULT/KNEEBOARD/IMAGES/a.png", "KNEEBOARD/A/B/IMAGES/a.png", "kneeboard/images/lower.png",
        ]))
        assert got == {"shared": ["lower.png"], "byType": {}}

    def test_a_mission_without_kneeboards_and_a_broken_archive(self):
        assert list_kneeboard_pages(miz([])) == {"shared": [], "byType": {}}
        assert list_kneeboard_pages(b"not a zip") == {"shared": [], "byType": {}}


class TestUpload:
    def test_the_upload_reports_them(self, client, simple_miz_bytes):
        up = client.post("/api/upload", data={"file": (io.BytesIO(simple_miz_bytes), "m.miz")},
                         content_type="multipart/form-data").get_json()
        assert up["kneeboardPages"] == list_kneeboard_pages(simple_miz_bytes)
        assert set(up["kneeboardPages"]) == {"shared", "byType"}
