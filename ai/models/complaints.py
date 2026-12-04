"""CPU-only multilingual complaint evidence for point-in-time utility replays."""

import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from math import asin, cos, isfinite, log, radians, sin, sqrt
from typing import Iterable

ROLE = "citizen_complaints"
POLICY_VERSION = "citizen-complaints-v1"
UNKNOWN = "ambiguous_or_unknown"
SYMPTOM_TERMS = {
    "low_water_pressure": (
        "low water pressure", "low pressure", "weak pressure", "pressure is low", "pressure is very low",
        "trickle", "pani kom", "chap kom", "chap onek kom", "panir chap kom", "pani pressure kom",
        "পানির চাপ খুব কম", "পানির চাপ কম", "চাপ একদম কম", "চাপ অনেক কম", "চাপ কম", "অল্প পানি",
    ),
    "no_water_supply": (
        "no water", "no water supply", "no running water", "water outage", "water supply off", "line dry", "dry tap",
        "pani nai", "pani nei", "pani ase na", "pani ashe na", "pani ashe nai",
        "পানি নেই", "পানি নাই", "পানি আসে না", "পানি আসছে না",
    ),
    "suspected_leakage": (
        "water leak", "pipe leak", "burst pipe", "pipe burst", "leaking pipe", "pipe leaking", "leaking",
        "leak", "pipe fete", "pani leak", "লিক", "পাইপ ফেটেছে", "পাইপ ফেটে গেছে", "পাইপ ফাটা", "পানি চুঁইয়ে পড়ছে",
    ),
    "waterlogging": ("waterlogging", "water logging", "flooded road", "jolaboddhota", "জলাবদ্ধতা", "পানি জমে"),
    "other_service_concern": (
        "dirty water", "smelly water", "water smells", "brown water", "nongra pani",
        "ঘোলা পানি", "নোংরা পানি", "পানিতে গন্ধ",
    ),
}
SYMPTOM_WEIGHTS = {
    "low_water_pressure": 0.8,
    "no_water_supply": 0.9,
    "suspected_leakage": 1.0,
    "waterlogging": 0.25,
    "other_service_concern": 0.35,
}


@dataclass(frozen=True)
class CitizenReport:
    report_id: str
    ts: datetime
    channel: str
    text: str
    language: str
    landmark: str | None = None
    dma_id_hint: str | None = None
    lat: float | None = None
    lon: float | None = None
    duplicate_of: str | None = None
    available_at: datetime | None = None

    def __post_init__(self) -> None:
        if self.ts.utcoffset() is None or (self.available_at is not None and self.available_at.utcoffset() is None):
            raise ValueError("Complaint timestamps must be timezone-aware.")
        object.__setattr__(self, "ts", self.ts.astimezone(timezone.utc))
        if self.available_at is not None:
            object.__setattr__(self, "available_at", self.available_at.astimezone(timezone.utc))
            if self.available_at < self.ts:
                raise ValueError("Complaint availability cannot precede the report.")


@dataclass(frozen=True)
class Dma:
    dma_id: str
    name: str


@dataclass(frozen=True)
class Landmark:
    landmark_id: str
    landmark: str
    aliases: str
    dma_id: str


@dataclass(frozen=True)
class DmaBoundary:
    dma_id: str
    # GeoJSON polygon order: exterior ring followed by optional holes, in (lon, lat).
    rings: tuple[tuple[tuple[float, float], ...], ...]


@dataclass(frozen=True)
class ComplaintConfig:
    recent_hours: float = 6.0
    context_hours: float = 48.0
    cluster_span_hours: float = 2.0
    duplicate_minutes: float = 30.0
    duplicate_distance_m: float = 150.0
    min_exact_tokens_without_specific_location: int = 5
    ngram_min: int = 2
    ngram_max: int = 4
    similarity_threshold: float = 0.82
    recency_half_life_hours: float = 3.0
    social_evidence_cap: float = 2.0
    full_evidence_units: float = 4.0
    corroboration_points: float = 10.0

    def __post_init__(self) -> None:
        positive = (self.recent_hours, self.context_hours, self.cluster_span_hours, self.duplicate_minutes,
                    self.duplicate_distance_m, self.recency_half_life_hours, self.full_evidence_units)
        if not all(isfinite(value) and value > 0 for value in positive) or self.context_hours < self.recent_hours:
            raise ValueError("Complaint time, distance and scoring scales must be positive with context at least as long as recent.")
        if not 1 <= self.ngram_min <= self.ngram_max or self.min_exact_tokens_without_specific_location < 1:
            raise ValueError("Invalid character n-gram range or exact-match token minimum.")
        if not 0 < self.similarity_threshold <= 1:
            raise ValueError("Similarity threshold must be within (0, 1].")
        if not 0 <= self.social_evidence_cap < self.full_evidence_units or not 0 <= self.corroboration_points <= 100:
            raise ValueError("The social cap must be below full scoring units and the channel bonus must be within 0–100.")


def _stamp(value: datetime) -> str:
    return value.isoformat().replace("+00:00", "Z")


def normalize_text(text: str) -> str:
    """Normalize script-independent punctuation and decimal digits without dropping Bangla marks."""
    characters = []
    for char in unicodedata.normalize("NFKC", text).casefold():
        category = unicodedata.category(char)
        if category == "Nd":
            characters.append(str(unicodedata.decimal(char)))
        elif category[0] in ("L", "M", "N"):
            characters.append(char)
        elif char not in ("\u200c", "\u200d", "\ufeff"):
            characters.append(" ")
    return " ".join("".join(characters).split())


def _matches(text: str, phrases: Iterable[str]) -> list[tuple[int, int, str]]:
    """Return longest non-overlapping whole-phrase matches, in reading order."""
    options = []
    for phrase in phrases:
        escaped = re.escape(phrase)
        for match in re.finditer(r"(?<!\S)" + escaped + r"(?!\S)", text):
            options.append((match.start(), match.end(), phrase))
    selected = []
    for start, end, phrase in sorted(options, key=lambda item: (-(item[1] - item[0]), item[0], item[2])):
        if all(end <= left or start >= right for left, right, _ in selected):
            selected.append((start, end, phrase))
    return sorted(selected)


NORMALIZED_TERMS = {
    normalize_text(term): symptom
    for symptom, terms in SYMPTOM_TERMS.items()
    for term in terms
}


def classify_symptoms(text: str) -> dict:
    """Return lexical labels, matched terms and an explicit uncertainty flag."""
    normalized = normalize_text(text)
    matches = _matches(normalized, NORMALIZED_TERMS)
    ambiguous_terms = set()
    for first, second in zip(matches, matches[1:]):
        connector = normalized[first[1]:second[0]].strip()
        if NORMALIZED_TERMS[first[2]] != NORMALIZED_TERMS[second[2]] and connector in {"or", "বা", "না", "নাকি"}:
            ambiguous_terms.update((first[0], second[0]))
    evidence = []
    for start, end, term in matches:
        previous = normalized[:start].split()
        following = normalized[end:].split()[:1]
        negated = (
            previous[-1:] in (["no"], ["not"], ["without"])
            or previous[-2:] in (["not", "a"], ["no", "visible"], ["without", "any"])
            or previous[-3:] == ["no", "sign", "of"]
            or following in (["না"], ["নেই"], ["নাই"])
        )
        status = "ambiguous" if start in ambiguous_terms else "negated" if negated else "matched"
        evidence.append({"term": term, "symptom": NORMALIZED_TERMS[term], "status": status})
    labels = sorted({hit["symptom"] for hit in evidence if hit["status"] != "negated"})
    ambiguous = not labels or bool(ambiguous_terms)
    return {
        "normalized_text": normalized,
        "symptoms": labels + [UNKNOWN] if ambiguous else labels,
        "symptom_matches": evidence,
        "ambiguous": ambiguous,
    }


def _coordinates(report: CitizenReport) -> tuple[float, float] | None:
    if report.lon is None or report.lat is None or not (-180 <= report.lon <= 180 and -90 <= report.lat <= 90):
        return None
    return report.lon, report.lat


def _in_ring(point: tuple[float, float], ring: tuple[tuple[float, float], ...]) -> bool:
    x, y = point
    inside = False
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        cross = (x - ax) * (by - ay) - (y - ay) * (bx - ax)
        if abs(cross) <= 1e-12 and min(ax, bx) <= x <= max(ax, bx) and min(ay, by) <= y <= max(ay, by):
            return True
        if (ay > y) != (by > y) and x < ax + (bx - ax) * (y - ay) / (by - ay):
            inside = not inside
    return inside


class _LocationResolver:
    def __init__(self, master: Iterable[Dma], gazetteer: Iterable[Landmark], boundaries: Iterable[DmaBoundary]):
        self.dmas = {dma.dma_id: dma for dma in master}
        self.boundaries = tuple(
            boundary for boundary in boundaries
            if boundary.dma_id in self.dmas and boundary.rings and all(len(ring) >= 4 for ring in boundary.rings)
        )
        self.terms: dict[str, set[tuple[str, str | None, str]]] = defaultdict(set)
        broad: dict[str, set[str]] = defaultdict(set)
        for dma in self.dmas.values():
            self._add(dma.name, dma.dma_id, None, "master_name")
        for row in gazetteer:
            if row.dma_id not in self.dmas:
                continue
            self._add(row.landmark, row.dma_id, row.landmark_id, "canonical_landmark")
            for alias in row.aliases.split("|"):
                self._add(alias, row.dma_id, row.landmark_id, "gazetteer_alias")
                tokens = normalize_text(alias).split()
                if len(tokens) >= 2 and tokens[1].isdigit():
                    broad[tokens[0]].add(row.dma_id)
        for prefix, ids in broad.items():
            if len(ids) > 1:
                for dma_id in ids:
                    self._add(prefix, dma_id, None, "broad_area")

    def _add(self, phrase: str, dma_id: str, landmark_id: str | None, method: str) -> None:
        normalized = normalize_text(phrase)
        if normalized:
            self.terms[normalized].add((dma_id, landmark_id, method))

    def resolve(self, report: CitizenReport, normalized: str) -> dict:
        signals = []
        warnings = []
        if report.dma_id_hint in self.dmas:
            signals.append({"method": "dma_hint", "term": report.dma_id_hint, "dma_ids": [report.dma_id_hint], "landmark_ids": []})
        elif report.dma_id_hint:
            warnings.append("Supplied DMA hint is absent from the master.")
        for source, text in (("landmark_field", normalize_text(report.landmark or "")), ("complaint_text", normalized)):
            for _, _, term in _matches(text, self.terms):
                entries = self.terms[term]
                kinds = {kind for _, _, kind in entries}
                recognized = "canonical_landmark" if "canonical_landmark" in kinds else min(kinds)
                signals.append({
                    "method": f"{source}:{recognized}",
                    "term": term,
                    "dma_ids": sorted({dma_id for dma_id, _, _ in entries}),
                    "landmark_ids": sorted({landmark_id for _, landmark_id, _ in entries if landmark_id}),
                })
        point = _coordinates(report)
        if point is not None:
            polygons = {
                boundary.dma_id for boundary in self.boundaries
                if _in_ring(point, boundary.rings[0]) and not any(_in_ring(point, hole) for hole in boundary.rings[1:])
            }
            if polygons:
                signals.append({"method": "point_in_polygon", "term": None, "dma_ids": sorted(polygons), "landmark_ids": []})
            else:
                warnings.append("Coordinates did not match supplied geometry. Polygon coverage is partial.")
        elif report.lon is not None or report.lat is not None:
            warnings.append("Coordinates were incomplete or outside valid bounds.")

        sets = [set(signal["dma_ids"]) for signal in signals]
        viable = set.intersection(*sets) if sets else set()
        candidates = set.union(*sets) if sets else set()
        dma_id = next(iter(viable)) if len(viable) == 1 else None
        status = "resolved" if dma_id else "ambiguous" if viable else "conflict" if candidates else "unresolved"
        return {
            "dma_id": dma_id,
            "status": status,
            "candidate_dma_ids": sorted(viable or candidates),
            "methods": sorted({signal["method"] for signal in signals}),
            "signals": signals,
            "warnings": warnings,
        }


@dataclass
class _Analysis:
    report: CitizenReport
    classification: dict
    location: dict
    duplicate_kind: str = "none"
    duplicate_target: str | None = None
    duplicate_reason: str | None = None
    duplicate_candidates: list[dict] = field(default_factory=list)
    best_subthreshold_comparison: dict | None = None
    root_id: str | None = None

    @property
    def text(self) -> str:
        return self.classification["normalized_text"]

    @property
    def symptoms(self) -> list[str]:
        return [UNKNOWN] if self.classification["ambiguous"] else self.classification["symptoms"]


def _cycle_members(edges: dict[str, str]) -> set[str]:
    visited = set()
    cycles = set()
    for start in edges:
        path: dict[str, int] = {}
        node = start
        while node in edges and node not in visited and node not in path:
            path[node] = len(path)
            node = edges[node]
        if node in path:
            cycles.update(item for item, index in path.items() if index >= path[node])
        visited.update(path)
    return cycles


def _link_explicit(records: dict[str, _Analysis]) -> None:
    edges = {
        report_id: row.report.duplicate_of for report_id, row in records.items()
        if row.report.duplicate_of is not None
    }
    cycles = _cycle_members(edges)
    for report_id, target_id in edges.items():
        row, target = records[report_id], records.get(target_id)
        if report_id in cycles or target_id in cycles:
            reason = "Explicit reference is in or points to a cycle."
        elif target is None:
            reason = "Explicit target is outside the visible context or absent."
        elif target.report.ts > row.report.ts:
            reason = "Explicit target is later than this report."
        elif row.location["dma_id"] is None or row.location["dma_id"] != target.location["dma_id"]:
            reason = "Explicit reference lacks a consistent resolved DMA."
        else:
            row.duplicate_kind = "explicit"
            row.duplicate_target = target_id
            row.duplicate_reason = "Source duplicate_of link with a consistent DMA and timestamp."
            continue
        row.duplicate_kind = "invalid_explicit"
        row.duplicate_reason = reason


def _record_roots(records: dict[str, _Analysis]) -> None:
    for start in records:
        path = []
        report_id = start
        while records[report_id].root_id is None and records[report_id].duplicate_target is not None:
            path.append(report_id)
            report_id = records[report_id].duplicate_target
        root = records[report_id].root_id or report_id
        records[report_id].root_id = root
        for member in path:
            records[member].root_id = root


def _tfidf(rows: list[_Analysis], config: ComplaintConfig) -> dict[str, dict[str, float]]:
    counters = {}
    document_frequency = Counter()
    for row in rows:
        text = row.text
        counts = Counter(
            text[index:index + size]
            for size in range(config.ngram_min, config.ngram_max + 1)
            for index in range(len(text) - size + 1)
        )
        counters[row.report.report_id] = counts
        document_frequency.update(counts.keys())
    total = len(rows)
    vectors = {}
    for report_id, counts in counters.items():
        weights = {
            gram: (1 + log(count)) * (1 + log((1 + total) / (1 + document_frequency[gram])))
            for gram, count in counts.items()
        }
        norm = sqrt(sum(weight * weight for weight in weights.values()))
        vectors[report_id] = {gram: weight / norm for gram, weight in weights.items()} if norm else {}
    return vectors


def _distance_m(first: tuple[float, float], second: tuple[float, float]) -> float:
    lon1, lat1, lon2, lat2 = map(radians, (*first, *second))
    chord = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371000 * asin(sqrt(min(1, chord)))


def _landmark_ids(row: _Analysis) -> set[str]:
    return {key for signal in row.location["signals"] for key in signal["landmark_ids"]}


def _pair_context(first: _Analysis, second: _Analysis, config: ComplaintConfig) -> tuple[bool, bool]:
    first_ids, second_ids = _landmark_ids(first), _landmark_ids(second)
    shared_landmark = bool(first_ids & second_ids)
    if first_ids and second_ids and not shared_landmark:
        return False, False
    first_point, second_point = _coordinates(first.report), _coordinates(second.report)
    if first_point is not None and second_point is not None:
        close = _distance_m(first_point, second_point) <= config.duplicate_distance_m
        return close, close
    return True, shared_landmark


def _likely_links(rows: list[_Analysis], config: ComplaintConfig) -> None:
    """Link to surviving earlier anchors only, without same-stage similarity chains."""
    for stage in ("exact", "near"):
        roots = [row for row in rows if row.duplicate_kind == "none"]
        vectors = _tfidf(roots, config) if stage == "near" else {}
        anchors: list[_Analysis] = []
        left = 0
        for row in roots:
            while left < len(anchors) and (row.report.ts - anchors[left].report.ts).total_seconds() > 60 * config.duplicate_minutes:
                left += 1
            accepted = []
            for other in anchors[left:]:
                if row.symptoms == [UNKNOWN] or row.symptoms != other.symptoms:
                    continue
                compatible, specific = _pair_context(row, other, config)
                if not compatible:
                    continue
                identical = row.text == other.text
                if stage == "exact":
                    if not identical:
                        continue
                    similarity = 1.0
                else:
                    if identical:
                        continue
                    first, second = vectors[row.report.report_id], vectors[other.report.report_id]
                    similarity = min(1.0, sum(value * second.get(gram, 0) for gram, value in first.items()))
                    if similarity < config.similarity_threshold:
                        best = row.best_subthreshold_comparison
                        if best is None or similarity > best["similarity"]:
                            row.best_subthreshold_comparison = {
                                "report_id": other.report.report_id,
                                "similarity": similarity,
                                "threshold": config.similarity_threshold,
                                "reason": "Similarity is below the near-duplicate threshold.",
                            }
                        continue
                same_channel = row.report.channel == other.report.channel
                distinct_wording = len(row.text.split()) >= config.min_exact_tokens_without_specific_location
                eligible = same_channel and (specific or (stage == "exact" and distinct_wording))
                if not same_channel:
                    reason = "Different intake channels. Retained as separate evidence."
                elif stage == "near" and not specific:
                    reason = "Text similarity without a shared landmark or nearby coordinates. Retained separately."
                elif not eligible:
                    reason = "Short exact wording without a shared landmark or nearby coordinates. Retained separately."
                elif stage == "exact":
                    reason = "Exact normalized text, matching symptoms, compatible location and same channel."
                else:
                    reason = "High character TF-IDF similarity, matching symptoms, shared location and same channel."
                candidate = {
                    "report_id": other.report.report_id, "stage": stage, "similarity": round(similarity, 4),
                    "time_difference_seconds": (row.report.ts - other.report.ts).total_seconds(),
                    "same_channel": same_channel, "eligible_for_link": eligible, "reason": reason,
                }
                row.duplicate_candidates.append(candidate)
                if eligible:
                    accepted.append(candidate)
            if accepted:
                winner = min(accepted, key=lambda item: (-item["similarity"], item["time_difference_seconds"], item["report_id"]))
                row.duplicate_kind = f"likely_{stage}"
                row.duplicate_target = winner["report_id"]
                row.duplicate_reason = winner["reason"]
            else:
                anchors.append(row)


def _clusters(group_roots: list[_Analysis], recent_start: datetime, config: ComplaintConfig) -> list[dict]:
    clusters: dict[str, list[list[_Analysis]]] = defaultdict(list)
    span = timedelta(hours=config.cluster_span_hours)
    for row in group_roots:
        for symptom in row.symptoms:
            groups = clusters[symptom]
            if not groups or row.report.ts - groups[-1][0].report.ts > span:
                groups.append([])
            groups[-1].append(row)
    result = []
    for symptom, groups in sorted(clusters.items()):
        for rows in groups:
            recent = [row for row in rows if row.report.ts >= recent_start]
            result.append({
                "symptom": symptom,
                "started_at": _stamp(rows[0].report.ts),
                "last_report_at": _stamp(rows[-1].report.ts),
                "effective_report_ids": [row.report.report_id for row in rows],
                "recent_report_ids": [row.report.report_id for row in recent],
                "recent_channels": sorted({row.report.channel for row in recent}),
            })
    return result


def _evidence(row: _Analysis, recent_start: datetime) -> dict:
    report = row.report
    limitations = []
    if row.classification["ambiguous"]:
        limitations.append("Symptom text is vague, unrecognized or offers competing interpretations.")
    if row.location["dma_id"] is None:
        limitations.append("The location could not be assigned reliably to one DMA.")
    return {
        "source_type": "citizen_report",
        "source_id": report.report_id,
        "report_id": report.report_id,
        "observed_at": _stamp(report.ts),
        "channel": report.channel,
        "source_language": report.language,
        "original_text": report.text,
        "normalized_text": row.text,
        "symptoms": row.classification["symptoms"],
        "symptom_matches": row.classification["symptom_matches"],
        "location": row.location,
        "in_recent_window": report.ts >= recent_start,
        "duplicate": {
            "kind": row.duplicate_kind, "source_duplicate_of": report.duplicate_of,
            "linked_to": row.duplicate_target, "effective_root_id": row.root_id,
            "reason": row.duplicate_reason, "candidates": row.duplicate_candidates,
            "best_subthreshold_comparison": row.best_subthreshold_comparison,
        },
        "limitations": limitations,
    }


def _score(
    recent_roots: list[_Analysis], clusters: list[dict], replay_at: datetime, config: ComplaintConfig
) -> tuple[float, float, float, float, list[_Analysis]]:
    social = other = 0.0
    scorable = []
    for row in recent_roots:
        relevance = max((SYMPTOM_WEIGHTS.get(symptom, 0) for symptom in row.symptoms), default=0)
        if relevance == 0:
            continue
        scorable.append(row)
        hours = (replay_at - row.report.ts).total_seconds() / 3600
        units = relevance * 2 ** (-hours / config.recency_half_life_hours)
        if row.report.channel == "social":
            social += units
        else:
            other += units
    capped_social = min(social, config.social_evidence_cap)
    volume = (100 - config.corroboration_points) * min((other + capped_social) / config.full_evidence_units, 1)
    corroboration = config.corroboration_points if any(
        cluster["symptom"] != UNKNOWN and len(cluster["recent_channels"]) >= 2 for cluster in clusters
    ) else 0.0
    return volume, corroboration, capped_social, other, scorable


def _assess_dma(
    dma_id: str, rows: list[_Analysis], unresolved: list[_Analysis], recent_start: datetime,
    replay_at: datetime, feed_available: bool, config: ComplaintConfig,
) -> dict:
    recent = [row for row in rows if row.report.ts >= recent_start]
    pending = [row for row in unresolved if row.report.ts >= recent_start]
    group_roots = [row for row in rows if row.duplicate_target is None]
    recent_roots = [row for row in group_roots if row.report.ts >= recent_start]
    clusters = _clusters(group_roots, recent_start, config)
    explicit = sum(row.duplicate_kind == "explicit" for row in recent)
    likely = sum(row.duplicate_kind.startswith("likely_") for row in recent)
    invalid = [row for row in recent if row.duplicate_kind == "invalid_explicit"]
    group_sizes = Counter(row.root_id for row in recent)
    heavy_ids = {root for root, size in group_sizes.items() if size >= 3}
    volume, bonus, social, other, scorable = _score(recent_roots, clusters, replay_at, config)
    scorable_ids = [row.report.report_id for row in scorable]
    ambiguous = [row.report.report_id for row in recent_roots if row.symptoms == [UNKNOWN]]
    patterns = []

    def pattern(code: str, explanation: str, ids: Iterable[str]) -> None:
        patterns.append({"code": code, "explanation": explanation, "evidence_report_ids": list(ids)})

    if heavy_ids:
        pattern("duplicate_heavy", "At least three recent reports share an effective evidence anchor.",
                (row.report.report_id for row in recent if row.root_id in heavy_ids))
    if ambiguous:
        pattern("ambiguous_complaints", "Some reports are vague or describe competing symptoms.", ambiguous)
    if scorable_ids:
        pattern("reported_service_concern", "Recent complaint evidence describes identifiable service symptoms.", scorable_ids)
    if pending:
        pattern("unresolved_location", "Reports mention this DMA among conflicting or ambiguous location signals.",
                (row.report.report_id for row in pending))
    if invalid:
        pattern("invalid_duplicate_reference", "Some explicit references could not be validated and the reports remain visible.",
                (row.report.report_id for row in invalid))
    if pending:
        pattern("unresolved_location", "Location evidence needs review before these reports are assigned.",
                (row.report.report_id for row in pending))
    if invalid:
        pattern("duplicate_link_review", "Some supplied duplicate references could not be verified.",
                (row.report.report_id for row in invalid))

    status, reliability, risk = "unavailable", "unavailable", None
    review = True
    action = "Check report-feed availability and verify service conditions through independent evidence."
    if feed_available:
        if scorable:
            status = "current"
            reliability = "low" if heavy_ids else "moderate" if bonus and not pending and not invalid else "limited"
            risk = round(min(volume + bonus, 100.0), 4)
            action = "Verify the reported service symptoms with fresh operating evidence."
        elif pending:
            status, reliability = "unresolved_location", "low"
            action = "Clarify locations before assigning complaint evidence to a DMA."
        elif recent:
            status, reliability = ("ambiguous_reports" if ambiguous else "duplicate_only"), "low"
            action = "Review the complaint text and earlier related reports."
        else:
            status, risk, review = "no_reports", 0.0, False
            action = "Monitor incoming reports and use other feeds to assess service conditions."

    return {
        "dma_id": dma_id,
        "role": ROLE,
        "replay_at": _stamp(replay_at),
        "observed_at": _stamp(recent[-1].report.ts) if recent else None,
        "risk_score": risk,
        "component_scores": {
            "recent_symptom_evidence": round(volume, 4) if risk is not None else None,
            "channel_corroboration": bonus if risk is not None else None,
        },
        "evidence_units": {"social_after_cap": round(social, 4), "other": round(other, 4)} if risk is not None else None,
        "risk_patterns": patterns,
        "reliability": reliability,
        "data_status": status,
        "review_required": review,
        "raw_report_count": len(recent),
        "context_report_count": len(rows),
        "explicit_duplicate_count": explicit,
        "after_explicit_count": len(recent) - explicit,
        "likely_duplicate_count": likely,
        "exact_match_candidate_count": sum(any(hit["stage"] == "exact" for hit in row.duplicate_candidates) for row in recent),
        "near_duplicate_candidate_count": sum(any(hit["stage"] == "near" for hit in row.duplicate_candidates) for row in recent),
        "effective_report_count": len(recent_roots),
        "scorable_effective_report_count": len(scorable),
        "complaint_clusters": clusters,
        "cluster_count": sum(bool(cluster["recent_report_ids"]) for cluster in clusters),
        "symptom_distribution": dict(sorted(Counter(symptom for row in recent_roots for symptom in row.symptoms).items())),
        "unresolved_report_count": len(pending),
        "evidence": [
            _evidence(row, recent_start)
            for row in sorted(rows + pending, key=lambda row: (row.report.ts, row.report.report_id))
        ],
        "recommended_action": action,
        "limitations": [
            "Complaint activity is a service signal. It cannot establish physical leakage or distinct households.",
            "Volume and similarity thresholds are demonstration assumptions. Source language labels are advisory.",
        ],
        "policy_version": POLICY_VERSION,
    }


def assess_complaints(
    reports: Iterable[CitizenReport] | None,
    *,
    replay_at: datetime,
    dma_master: Iterable[Dma],
    landmarks: Iterable[Landmark] = (),
    boundaries: Iterable[DmaBoundary] = (),
    feed_available: bool = True,
    config: ComplaintConfig = ComplaintConfig(),
) -> dict:
    """Return one assessment per master DMA and preserve unresolved reports separately."""
    if replay_at.utcoffset() is None:
        raise ValueError("Replay timestamp must be timezone-aware.")
    replay_at = replay_at.astimezone(timezone.utc)
    context_start = replay_at - timedelta(hours=config.context_hours)
    recent_start = replay_at - timedelta(hours=config.recent_hours)
    resolver = _LocationResolver(dma_master, landmarks, boundaries)
    unique: dict[str, CitizenReport] = {}
    for report in reports if reports is not None else ():
        if not context_start <= report.ts <= replay_at or (report.available_at is not None and report.available_at > replay_at):
            continue
        existing = unique.get(report.report_id)
        if existing is not None and existing != report:
            raise ValueError(f"Conflicting as-of report payloads for {report.report_id}.")
        unique[report.report_id] = report
    records = {}
    by_dma = defaultdict(list)
    unresolved = []
    for report in sorted(unique.values(), key=lambda item: (item.ts, item.report_id)):
        classification = classify_symptoms(report.text)
        location = resolver.resolve(report, classification["normalized_text"])
        row = _Analysis(report, classification, location)
        records[report.report_id] = row
        if location["dma_id"] is None:
            unresolved.append(row)
        else:
            by_dma[location["dma_id"]].append(row)

    _link_explicit(records)
    for rows in by_dma.values():
        _likely_links(rows, config)
    _record_roots(records)
    available = feed_available and reports is not None
    pending_by_dma = defaultdict(list)
    for row in unresolved:
        for dma_id in row.location["candidate_dma_ids"]:
            pending_by_dma[dma_id].append(row)
    unresolved_count = sum(row.report.ts >= recent_start for row in unresolved)
    return {
        "replay_at": _stamp(replay_at),
        "feed_available": available,
        "raw_report_count": sum(report.ts >= recent_start for report in unique.values()),
        "by_dma": {
            dma_id: _assess_dma(dma_id, by_dma[dma_id], pending_by_dma[dma_id], recent_start, replay_at, available, config)
            for dma_id in sorted(resolver.dmas)
        },
        "unresolved_report_count": unresolved_count,
        "unresolved_review_required": unresolved_count > 0,
        "unresolved_reports": [_evidence(row, recent_start) for row in unresolved],
    }
