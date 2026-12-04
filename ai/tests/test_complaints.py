"""Independent complaint fixtures and replay checks against the supplied pack."""

import json
import random
import unittest
from dataclasses import replace
from datetime import datetime, timedelta
from itertools import permutations

from ai.generate_history import PACK_DIR
from ai.models.complaints import (
    UNKNOWN,
    CitizenReport,
    ComplaintConfig,
    Dma,
    DmaBoundary,
    Landmark,
    assess_complaints,
    classify_symptoms,
    normalize_text,
)
from ai.tests import test_hydraulic
from ai.tests.test_phase2 import files_digest, read_csv

REPLAY = datetime.fromisoformat("2025-12-01T18:00:00Z")
DMA = "DMA-TST-001"
OTHER = "DMA-TST-002"
MASTER = (Dma(DMA, "Test Canal"), Dma(OTHER, "Test Depot"))
GAZETTEER = (
    Landmark("LM-T1", "Canal Gate", "Khal Gate|খাল গেট|Test 10", DMA),
    Landmark("LM-T2", "Canal Office", "Canal office", DMA),
    Landmark("LM-T3", "Depot Gate", "Test 12", OTHER),
)
BOUNDARY = DmaBoundary(DMA, (((90.0, 23.0), (90.1, 23.0), (90.1, 23.1), (90.0, 23.1), (90.0, 23.0)),))


def report(report_id, text="No water near Canal Gate", *, minutes_ago=30, **kwargs):
    return replace(
        CitizenReport(report_id, REPLAY - timedelta(minutes=minutes_ago), "social", text, "en", dma_id_hint=DMA),
        **kwargs,
    )


def batch(rows, *, config=ComplaintConfig(), **kwargs):
    return assess_complaints(
        rows, replay_at=REPLAY, dma_master=MASTER, landmarks=GAZETTEER, boundaries=(BOUNDARY,), config=config, **kwargs,
    )


def target(rows, **kwargs):
    return batch(rows, **kwargs)["by_dma"][DMA]


def indexed(result):
    return {row["report_id"]: row for row in result["evidence"]}


class ComplaintFixtureTests(unittest.TestCase):
    def test_bangla_normalization_preserves_letters_and_marks(self):
        self.assertEqual(normalize_text("  ধানমন্ডি ২৭-এ,  পানি নেই! "), "ধানমন্ডি 27 এ পানি নেই")
        self.assertEqual(normalize_text("পা\u200dনি"), "পানি")

    def test_english_and_banglish_normalization(self):
        self.assertEqual(normalize_text(" LOW-Water\tPRESSURE!! "), "low water pressure")
        self.assertEqual(normalize_text("ＰＡＮＩ--KOM!!!"), "pani kom")
        raw = "PANI-KOM! near Khal Gate"
        shown = indexed(target([report("A", raw)]))["A"]
        self.assertEqual(shown["original_text"], raw)
        self.assertEqual(shown["normalized_text"], "pani kom near khal gate")
        self.assertEqual(shown["symptoms"], ["low_water_pressure"])
        self.assertEqual(normalize_text("low\u200bpressure"), "low pressure")

    def test_multilingual_classification_ignores_source_language_label(self):
        examples = {
            "চাপ একদম কম": "low_water_pressure",
            "pani ashe na": "no_water_supply",
            "পাইপ ফেটেছে": "suspected_leakage",
            "jolaboddhota": "waterlogging",
            "NONGRA PANI": "other_service_concern",
        }
        for text, symptom in examples.items():
            with self.subTest(text=text):
                shown = indexed(target([report("A", text, language="en")]))["A"]
                self.assertEqual(shown["symptoms"], [symptom])
                self.assertEqual(shown["source_language"], "en")
                self.assertEqual(shown["symptom_matches"][0]["status"], "matched")

    def test_multiple_symptoms_count_one_evidence_root(self):
        result = target([report("A", "Low pressure and dirty water")])
        self.assertEqual(indexed(result)["A"]["symptoms"], ["low_water_pressure", "other_service_concern"])
        self.assertEqual(result["effective_report_count"], 1)
        self.assertEqual(result["cluster_count"], 2)
        self.assertEqual(result["symptom_distribution"], {"low_water_pressure": 1, "other_service_concern": 1})

    def test_vague_negated_and_ambiguous_text_is_reviewable(self):
        for text in ("", "help water", "no leak", "not a leak", "WATERLOGGING OR NO WATER", "জলাবদ্ধতা না পানি নেই"):
            with self.subTest(text=text):
                result = target([report("A", text)])
                self.assertIn(UNKNOWN, indexed(result)["A"]["symptoms"])
                self.assertEqual(result["data_status"], "ambiguous_reports")
                self.assertIsNone(result["risk_score"])
                self.assertTrue(result["review_required"])
        self.assertEqual(classify_symptoms("waterlogging")["symptoms"], ["waterlogging"])

    def test_ingestion_repeats_and_exact_same_channel_duplicate(self):
        a = report("A", minutes_ago=35)
        b = report("B", "NO WATER near Canal Gate!!!")
        result = target([b, a, a, b])
        self.assertEqual((result["raw_report_count"], result["effective_report_count"]), (2, 1))
        self.assertEqual(result["exact_match_candidate_count"], 1)
        self.assertEqual(result["likely_duplicate_count"], 1)
        self.assertEqual(indexed(result)["B"]["duplicate"]["kind"], "likely_exact")
        self.assertEqual(indexed(result)["B"]["duplicate"]["effective_root_id"], "A")
        with self.assertRaisesRegex(ValueError, "Conflicting as-of report"):
            target([a, replace(a, text="low pressure")])

    def test_valid_explicit_links_can_span_languages_and_channels(self):
        a = report("A", minutes_ago=32)
        b = report("B", "পানি নেই", channel="app", duplicate_of="A")
        result = target([a, b])
        self.assertEqual(result["explicit_duplicate_count"], 1)
        self.assertEqual(result["after_explicit_count"], 1)
        self.assertEqual(result["likely_duplicate_count"], 0)
        self.assertEqual(result["effective_report_count"], 1)
        self.assertEqual(indexed(result)["B"]["duplicate"]["kind"], "explicit")

    def test_generic_exact_wording_without_specific_location_stays_separate(self):
        a = report("A", "No water", minutes_ago=32)
        b = report("B", "No water")
        result = target([a, b])
        self.assertEqual(result["exact_match_candidate_count"], 1)
        self.assertEqual(result["likely_duplicate_count"], 0)
        self.assertEqual(result["effective_report_count"], 2)
        self.assertIn("Short exact wording", indexed(result)["B"]["duplicate"]["candidates"][0]["reason"])

    def test_explicit_duplicate_chains_resolve_to_one_anchor(self):
        a = report("A", minutes_ago=35)
        b = report("B", minutes_ago=32, duplicate_of="A")
        c = report("C", duplicate_of="B")
        result = target([c, b, a])
        self.assertEqual(result["explicit_duplicate_count"], 2)
        self.assertEqual(result["effective_report_count"], 1)
        self.assertEqual(indexed(result)["C"]["duplicate"]["effective_root_id"], "A")

    def test_cycles_cannot_collapse_reports(self):
        cases = [report("A", duplicate_of="B"), report("B", duplicate_of="A"), report("C", duplicate_of="C")]
        result = target(cases)
        self.assertEqual(result["explicit_duplicate_count"], 0)
        self.assertEqual(result["effective_report_count"], 3)
        self.assertTrue(all("cycle" in row["duplicate"]["reason"] for row in result["evidence"]))

    def test_invalid_duplicate_references_do_not_move_evidence(self):
        rows = [
            report("A", duplicate_of="missing"),
            report("B", "Low pressure at Canal Office", duplicate_of="C"),
            report("C", "Low pressure at Depot Gate", dma_id_hint=OTHER),
            report("D", "Dirty water at Canal Office", minutes_ago=40, duplicate_of="A"),
        ]
        result = target(rows)
        shown = indexed(result)
        self.assertEqual(result["explicit_duplicate_count"], 0)
        self.assertEqual(result["effective_report_count"], 3)
        self.assertIn("outside", shown["A"]["duplicate"]["reason"])
        self.assertIn("DMA", shown["B"]["duplicate"]["reason"])
        self.assertIn("later", shown["D"]["duplicate"]["reason"])

    def test_character_tfidf_can_link_nearly_identical_text(self):
        a = report("A", "No water at the Canal Gate apartment block since morning", minutes_ago=32)
        b = report("B", "No water at the Canal Gate apartment blok since morning")
        result = target([a, b])
        self.assertEqual(result["near_duplicate_candidate_count"], 1)
        self.assertEqual(result["likely_duplicate_count"], 1)
        candidate = indexed(result)["B"]["duplicate"]["candidates"][0]
        self.assertGreaterEqual(candidate["similarity"], 0.82)
        self.assertLess(candidate["similarity"], 1)
        self.assertEqual(indexed(result)["B"]["duplicate"]["kind"], "likely_near")

    def test_similar_text_across_channels_retains_corroboration(self):
        a = report("A", "Low pressure near Canal Gate", minutes_ago=32)
        b = report("B", "Low pressure near Canal Gate", channel="app")
        result = target([a, b])
        self.assertEqual(result["exact_match_candidate_count"], 1)
        self.assertEqual(result["likely_duplicate_count"], 0)
        self.assertEqual(result["effective_report_count"], 2)
        self.assertEqual(result["cluster_count"], 1)
        self.assertEqual(result["component_scores"]["channel_corroboration"], 10)
        self.assertIn("Different intake channels", indexed(result)["B"]["duplicate"]["candidates"][0]["reason"])

    def test_near_text_without_a_specific_location_stays_separate(self):
        a = report("A", "No water at the apartment block since early morning", minutes_ago=32)
        b = report("B", "No water at the apartment blok since early morning")
        result = target([a, b])
        self.assertEqual(result["near_duplicate_candidate_count"], 1)
        self.assertEqual(result["likely_duplicate_count"], 0)
        self.assertEqual(result["effective_report_count"], 2)

    def test_related_reports_are_clustered_without_text_linkage(self):
        a = report("A", "Low pressure near Canal Gate", minutes_ago=32)
        b = report("B", "Khal Gate e pani kom", channel="call_center", language="en")
        result = target([a, b])
        self.assertEqual(result["effective_report_count"], 2)
        self.assertEqual(result["cluster_count"], 1)
        self.assertEqual(result["complaint_clusters"][0]["symptom"], "low_water_pressure")

    def test_different_dmas_landmarks_or_distant_points_do_not_deduplicate(self):
        a = report("A", "No water", minutes_ago=32, landmark="Canal Gate", lat=23.01, lon=90.01)
        b = report("B", "No water", landmark="Canal Office")
        c = report("C", "No water", dma_id_hint=OTHER, landmark="Depot Gate")
        d = report("D", "No water", landmark="Canal Gate", lat=23.08, lon=90.08)
        result = batch([a, b, c, d])
        self.assertEqual(result["by_dma"][DMA]["effective_report_count"], 3)
        self.assertEqual(result["by_dma"][OTHER]["effective_report_count"], 1)

    def test_time_windows_separate_duplicates_and_clusters(self):
        a = report("A", minutes_ago=180)
        b = report("B", minutes_ago=20)
        context_only = report("C", minutes_ago=500, channel="app")
        result = target([a, b, context_only])
        self.assertEqual(result["raw_report_count"], 2)
        self.assertEqual(result["context_report_count"], 3)
        self.assertEqual(result["effective_report_count"], 2)
        self.assertEqual(result["likely_duplicate_count"], 0)
        self.assertEqual(result["cluster_count"], 2)
        self.assertFalse(indexed(result)["C"]["in_recent_window"])

    def test_missing_dma_hint_resolves_by_canonical_alias_and_polygon(self):
        rows = [
            report("A", "No water", dma_id_hint=None, landmark="Canal Gate"),
            report("B", "খাল গেট পানি নেই", dma_id_hint=None),
            report("C", "No water", dma_id_hint=None, lat=23.05, lon=90.05),
        ]
        result = target(rows)
        shown = indexed(result)
        self.assertEqual(result["raw_report_count"], 3)
        self.assertIn("landmark_field:canonical_landmark", shown["A"]["location"]["methods"])
        self.assertIn("complaint_text:gazetteer_alias", shown["B"]["location"]["methods"])
        self.assertIn("point_in_polygon", shown["C"]["location"]["methods"])

    def test_ambiguous_prefix_and_conflicting_signals_remain_unresolved(self):
        rows = [
            report("A", "No water in Test", dma_id_hint=None),
            report("B", "No water", landmark="Depot Gate", lat=23.05, lon=90.05),
            report("C", "No water in Test 10", dma_id_hint=None),
            report("D", "Low pressure", dma_id_hint=None, lat=23.05),
            report("E", "Low pressure in contest", dma_id_hint=None),
        ]
        result = batch(rows)
        shown = {row["report_id"]: row["location"] for row in result["unresolved_reports"]}
        self.assertEqual(result["unresolved_report_count"], 4)
        self.assertEqual(shown["A"]["status"], "ambiguous")
        self.assertEqual(shown["B"]["status"], "conflict")
        self.assertEqual(shown["D"]["status"], "unresolved")
        self.assertEqual(shown["E"]["status"], "unresolved")
        self.assertEqual(result["by_dma"][DMA]["raw_report_count"], 1)
        self.assertEqual(result["by_dma"][OTHER]["unresolved_report_count"], 2)

    def test_unknown_hint_resolves_only_with_other_supported_location(self):
        result = batch([report("A", "No water", dma_id_hint="DMA-XXX-999"), report("B", dma_id_hint="DMA-XXX-999")])
        self.assertEqual(result["unresolved_report_count"], 1)
        self.assertEqual(result["by_dma"][DMA]["raw_report_count"], 1)

    def test_unavailable_feed_and_empty_window_have_distinct_states(self):
        unavailable = target(None)
        self.assertEqual(unavailable["data_status"], "unavailable")
        self.assertIsNone(unavailable["risk_score"])
        cached = target([report("A")], feed_available=False)
        self.assertEqual(cached["raw_report_count"], 1)
        self.assertIsNone(cached["risk_score"])
        empty = target([report("old", minutes_ago=420)])
        self.assertEqual(empty["data_status"], "no_reports")
        self.assertEqual(empty["risk_score"], 0)
        self.assertEqual(empty["reliability"], "unavailable")
        self.assertIsNone(empty["observed_at"])

    def test_future_and_late_reports_excluded(self):
        rows = [
            report("A"), report("F", minutes_ago=-1),
            report("L", minutes_ago=15, available_at=REPLAY + timedelta(seconds=1)),
        ]
        result = target(rows)
        self.assertEqual(result["raw_report_count"], 1)
        self.assertEqual(list(indexed(result)), ["A"])

    def test_scoring_recency_social_cap_and_strict_json(self):
        recent = target([report("A", minutes_ago=1)])
        older = target([report("A", minutes_ago=300)])
        self.assertGreater(recent["risk_score"], older["risk_score"])
        messages = [
            report(f"R-{index}", f"Water leak at road section {index}", minutes_ago=1,
                   landmark="Canal Gate" if index % 2 else "Canal Office")
            for index in range(70)
        ]
        limited = target(messages, config=ComplaintConfig(similarity_threshold=1))
        self.assertLessEqual(limited["risk_score"], 45)
        self.assertLessEqual(limited["evidence_units"]["social_after_cap"], 2)
        diversified = [replace(row, channel="call_center" if i % 2 else "app") for i, row in enumerate(messages)]
        maximum = target(diversified, config=ComplaintConfig(similarity_threshold=1))
        self.assertEqual(maximum["risk_score"], 100)
        self.assertEqual(maximum, json.loads(json.dumps(maximum, allow_nan=False, ensure_ascii=False)))

    def test_results_independent_of_input_order(self):
        rows = [report("A", minutes_ago=39), report("B", duplicate_of="A"), report("C", "পানি নেই", language="bn")]
        one = batch(rows)
        for order in permutations(rows):
            self.assertEqual(one, batch(order))


def _load_report_rows(rows):
    return [
        CitizenReport(
            report_id=row["report_id"], ts=datetime.fromisoformat(row["ts"]), channel=row["channel"],
            text=row["text"], language=row["language"], landmark=row["landmark"] or None,
            dma_id_hint=row["dma_id_hint"] or None, lat=float(row["lat"]) if row["lat"] else None,
            lon=float(row["lon"]) if row["lon"] else None, duplicate_of=row["duplicate_of"] or None,
        )
        for row in rows
    ]


class ComplaintReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_hashes = files_digest(PACK_DIR)
        samples = PACK_DIR / "samples"
        cls.master = [Dma(row["dma_id"], row["name"]) for row in read_csv(samples / "dma_master.csv")]
        cls.landmarks = [
            Landmark(row["landmark_id"], row["landmark"], row["aliases"], row["dma_id"])
            for row in read_csv(samples / "landmark_gazetteer.csv")
        ]
        geometry = json.loads((samples / "dma_boundaries.geojson").read_text(encoding="utf-8"))
        cls.boundaries = [
            DmaBoundary(
                feature["properties"]["dma_id"],
                tuple(tuple(tuple(point) for point in ring) for ring in feature["geometry"]["coordinates"]),
            )
            for feature in geometry["features"]
        ]
        cls.starter = _load_report_rows(read_csv(samples / "citizen_reports.csv"))
        directory = PACK_DIR / "scenarios" / "scenario_b_report_flood"
        cls.burst = _load_report_rows(read_csv(directory / "citizen_reports_burst.csv"))
        cls.b_metrics = read_csv(directory / "dma_metrics_overlay.csv")

    @classmethod
    def tearDownClass(cls):
        if files_digest(PACK_DIR) != cls.original_hashes:
            raise AssertionError("A supplied Data_Pack file changed during complaint validation.")

    def assess(self, rows):
        return assess_complaints(
            rows, replay_at=REPLAY, dma_master=self.master, landmarks=self.landmarks, boundaries=self.boundaries,
        )

    def test_baseline_eight_dmas_language_mismatch_and_context(self):
        result = self.assess(self.starter)
        self.assertEqual(len(result["by_dma"]), 8)
        self.assertEqual(result["raw_report_count"], 3)
        gul = result["by_dma"]["DMA-GUL-014"]
        self.assertEqual((gul["raw_report_count"], gul["explicit_duplicate_count"], gul["effective_report_count"]), (3, 1, 2))
        self.assertGreater(gul["risk_score"], 0)
        self.assertEqual(gul["component_scores"]["channel_corroboration"], 10)
        mdp = result["by_dma"]["DMA-MDP-007"]
        self.assertEqual(mdp["raw_report_count"], 0)
        self.assertEqual(indexed(mdp)["RPT-1010"]["symptoms"], ["low_water_pressure"])

    def test_actual_gazetteer_longest_alias_and_mirpur_ambiguity(self):
        rows = [
            report("A", "Mirpur 10 e pani nei", dma_id_hint=None),
            report("B", "MIRPUR: low pressure", dma_id_hint=None),
            report("C", "পানি নেই", dma_id_hint=None, landmark="মিরপুর-১২"),
        ]
        result = self.assess(rows)
        self.assertEqual(result["by_dma"]["DMA-MDP-007"]["raw_report_count"], 1)
        self.assertEqual(result["by_dma"]["DMA-MDP-019"]["raw_report_count"], 1)
        self.assertEqual(result["unresolved_report_count"], 1)
        self.assertEqual(result["unresolved_reports"][0]["location"]["status"], "ambiguous")

    def test_scenario_b_raw_explicit_gazetteer_and_related_clusters(self):
        timestamps = [row.ts for row in self.burst]
        self.assertEqual(len(timestamps), 10)
        self.assertEqual(max(timestamps) - min(timestamps), timedelta(minutes=18))
        before = self.assess(self.starter)["by_dma"]["DMA-DHN-003"]
        after = self.assess(self.starter + self.burst)["by_dma"]["DMA-DHN-003"]
        self.assertEqual(before["raw_report_count"], 0)
        self.assertEqual(after["raw_report_count"], 10)
        self.assertEqual(after["explicit_duplicate_count"], 4)
        self.assertEqual(after["after_explicit_count"], 6)
        missing_hints = [row for row in self.burst if row.dma_id_hint is None]
        self.assertEqual(len(missing_hints), 3)
        for row in missing_hints:
            location = indexed(after)[row.report_id]["location"]
            self.assertEqual(location["dma_id"], "DMA-DHN-003")
            self.assertIn("landmark_field:canonical_landmark", location["methods"])
        low_pressure = next(cluster for cluster in after["complaint_clusters"] if cluster["symptom"] == "low_water_pressure")
        self.assertEqual(low_pressure["recent_report_ids"], ["RPT-B-0004", "RPT-B-0007"])
        self.assertEqual(after["effective_report_count"], after["after_explicit_count"] - after["likely_duplicate_count"])
        patterns = [pattern["code"] for pattern in after["risk_patterns"]]
        self.assertIn("duplicate_heavy", patterns)
        self.assertEqual(len(patterns), len(set(patterns)))
        dry_line = indexed(after)["RPT-B-0005"]["duplicate"]
        self.assertEqual(dry_line["best_subthreshold_comparison"]["report_id"], "RPT-B-0001")
        self.assertLess(dry_line["best_subthreshold_comparison"]["similarity"], 0.82)

    def test_scenario_reimport_and_shuffled_input_produce_identical_results(self):
        expected = self.assess(self.starter + self.burst)
        shuffled = self.starter + self.burst + self.burst
        random.Random(2026).shuffle(shuffled)
        self.assertEqual(expected, self.assess(shuffled))

    def test_combined_b_c_keeps_the_roles_independent_in_both_orders(self):
        # Compose each role's public result at a shared clock, with independent adapter inputs.
        hydraulic = test_hydraulic.HydraulicReplayTests()
        hydraulic.setUpClass()
        self.addCleanup(hydraulic.tearDownClass)
        clock = datetime.fromisoformat(self.b_metrics[0]["ts"])
        self.assertEqual(clock, REPLAY)
        snapshots = []
        for sequence in permutations(("B", "C")):
            state = {"reports": self.starter, "sensor_updates": []}
            for replay in sequence:
                if replay == "B":
                    state["reports"] = state["reports"] + self.burst
                else:
                    state["sensor_updates"] = hydraulic.c_updates
            snapshots.append((
                self.assess(state["reports"]),
                {dma: hydraulic.result(dma, updates=state["sensor_updates"]) for dma in hydraulic.dma_ids},
            ))
        self.assertEqual(snapshots[0], snapshots[1])
        citizen, pressure = snapshots[0]
        self.assertEqual(citizen["by_dma"]["DMA-DHN-003"]["raw_report_count"], 10)
        self.assertEqual(pressure["DMA-DHN-003"]["observation_age_seconds"], 34 * 3600)
        self.assertIsNone(pressure["DMA-GUL-014"]["risk_score"])
        self.assertIsNone(pressure["DMA-MDP-007"]["risk_score"])
