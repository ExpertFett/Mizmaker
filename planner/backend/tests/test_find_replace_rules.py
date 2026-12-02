"""Find and replace in names follows the rules of the on-screen preview
(v1.19.177). The Renamer tab previews a pattern with JavaScript's rules
(case-insensitive, `$1` groups) and sends the flag as `useRegex`; the
download used to read only `regex`, so a pattern was replaced as plain text
and the names in the .miz did not match what the page had shown."""

from __future__ import annotations

from services.unit_editor import _find_replace_names, apply_unit_edits

TEXT = '["name"] = "Enfield-1",\n["name"] = "uzi-2",\n["name"] = "Texaco $5",'


class TestPatternRules:
    def test_dollar_groups_work_like_the_preview(self):
        out, n = _find_replace_names(TEXT, r"(\w+)-(\d)", "$2_$1", True, True, True)
        assert n == 2 and '"1_Enfield"' in out and '"2_uzi"' in out

    def test_python_style_groups_still_work(self):
        out, _ = _find_replace_names(TEXT, r"(\w+)-(\d)", r"\2-\1", True, True, True)
        assert '"1-Enfield"' in out

    def test_a_pattern_ignores_case_like_the_preview(self):
        out, n = _find_replace_names(TEXT, "UZI", "Colt", True, True, True)
        assert n == 1 and '"Colt-2"' in out

    def test_whole_match_and_literal_dollar(self):
        out, _ = _find_replace_names(TEXT, r"Enfield", "[$&] $$1", True, True, True)
        assert '"[Enfield] $1-1"' in out

    def test_plain_text_is_untouched_by_the_pattern_rules(self):
        out, n = _find_replace_names(TEXT, "$5", "$1", False, True, True)
        assert n == 1 and '"Texaco $1"' in out
        out, n = _find_replace_names(TEXT, "UZI", "Colt", False, True, True)
        assert n == 0 and out == TEXT


class TestTheFlagReachesTheEdit:
    def test_use_regex_is_honoured(self):
        out, _ = apply_unit_edits(TEXT, [{"field": "findReplace", "value": {"find": r"^(\w+)-", "replace": "$1 ", "useRegex": True}}])
        assert '"Enfield 1"' in out and '"uzi 2"' in out

    def test_regex_is_still_honoured(self):
        out, _ = apply_unit_edits(TEXT, [{"field": "findReplace", "value": {"find": r"^(\w+)-", "replace": "$1 ", "regex": True}}])
        assert '"Enfield 1"' in out

    def test_without_the_flag_it_is_plain_text(self):
        out, _ = apply_unit_edits(TEXT, [{"field": "findReplace", "value": {"find": r"^(\w+)-", "replace": "x"}}])
        assert out == TEXT
