"""HTTP route for Mission compare (services/mission_compare.py).

  POST /api/compare   multipart/form-data

  With a session:   sessionId + file        the loaded mission against another .miz.
                    otherIs = "before" (default: the uploaded file is the OLDER
                    version) or "after".
  Without one:      before + after          two .miz files, nothing else needed.

The session form compares the mission AS UPLOADED, not with edits that are
still waiting for a download. Both files are only read.
"""

from __future__ import annotations

from flask import jsonify, request

from services.mission_compare import compare_miz


def _miz(field: str):
    f = request.files.get(field)
    if f is None or not f.filename or not f.filename.lower().endswith(".miz"):
        return None, None
    return f.read(), f.filename


def register_compare_routes(app, session_auth) -> None:
    """`session_auth(sid)` returns (session, token, role) or aborts, as in app.py."""

    @app.route("/api/compare", methods=["POST"])
    def mission_compare():
        sid = request.form.get("sessionId")
        if sid:
            session, _token, _role = session_auth(sid)
            other, other_name = _miz("file")
            if other is None:
                return jsonify({"error": "Choose a .miz file to compare with"}), 400
            mine, mine_name = session["miz_bytes"], session.get("filename") or "loaded mission"
            if (request.form.get("otherIs") or "before") == "after":
                before, before_name, after, after_name = mine, mine_name, other, other_name
            else:
                before, before_name, after, after_name = other, other_name, mine, mine_name
        else:
            before, before_name = _miz("before")
            after, after_name = _miz("after")
            if before is None or after is None:
                return jsonify({"error": "Two .miz files are needed: before and after"}), 400
        try:
            return jsonify(compare_miz(before, after, before_name, after_name))
        except Exception as e:
            return jsonify({"error": f"Could not compare the missions: {e}"}), 400
