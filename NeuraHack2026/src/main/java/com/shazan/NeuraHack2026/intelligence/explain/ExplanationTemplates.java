package com.shazan.NeuraHack2026.intelligence.explain;

import com.shazan.NeuraHack2026.intelligence.fusion.RiskType;
import com.shazan.NeuraHack2026.intelligence.role.Evidence;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * EN + BN explanation text filled only from evidence. Bangla sentences reuse the exact number
 * tokens of the English evidence text, so every number in an explanation exists in the evidence.
 * Soft wording only: "suspected", "needs verification", "unusual pattern".
 */
public final class ExplanationTemplates {

    /** Numbers as written in evidence text: 21.5, +17%, -150, 14:00Z. IDs such as PE-4401 are skipped. */
    public static final Pattern NUMBER_TOKEN = Pattern.compile("(?<![\\w-])[+-]?\\d+(?::\\d{2}Z|\\.\\d+)?%?");

    public static final Set<String> BANNED_WORDS = Set.of("theft", "illegal", "confirmed leak", "stealing", "fraud");

    private static final List<String> CODE_ORDER = List.of(
            "NIGHT_FLOW_UP", "LOSS_UP", "LOSS_NEGATIVE", "DEMAND_SURGE", "CONSUMPTION_CHANGE", "NIGHT_FLOW",
            "APPARENT_LOSS", "PRESSURE_EVENT", "FEED_STALE", "FEED_OFFLINE", "REPORT_CLUSTER", "VIRAL_BURST",
            "DATA_FLAGS", "WO_OPEN", "CRITICAL_SITES");

    private static final Map<String, String> RISK_EN = Map.of(
            RiskType.SUSPECTED_LEAK, "Suspected leak - needs verification.",
            RiskType.SUSPECTED_LEAK_WITH_DEMAND, "Suspected leak together with a demand surge - needs verification.",
            RiskType.REPORT_DRIVEN_SUSPICION, "Citizen reports suggest a supply problem, but meter data look normal - needs verification.",
            RiskType.DATA_ARTIFACT, "The unusual numbers look like a billing or meter data artifact, not a leak.",
            RiskType.PRESSURE_ISSUE, "Pressure stress detected - needs verification.",
            RiskType.UNUSUAL_PATTERN, "Unusual pattern in meter data - needs analyst review.",
            RiskType.DEMAND_SURGE, "Demand surge: consumption and inflow rose together; no leak signal.",
            RiskType.NORMAL, "No unusual pattern.",
            RiskType.UNCLASSIFIED, "Signals could not be classified automatically - manual review.");

    private static final Map<String, String> RISK_BN = Map.of(
            RiskType.SUSPECTED_LEAK, "সম্ভাব্য লিক - যাচাই প্রয়োজন।",
            RiskType.SUSPECTED_LEAK_WITH_DEMAND, "চাহিদা বৃদ্ধির সাথে সম্ভাব্য লিক - যাচাই প্রয়োজন।",
            RiskType.REPORT_DRIVEN_SUSPICION, "নাগরিক অভিযোগে সরবরাহ সমস্যার ইঙ্গিত, কিন্তু মিটার ডেটা স্বাভাবিক - যাচাই প্রয়োজন।",
            RiskType.DATA_ARTIFACT, "অস্বাভাবিক সংখ্যাগুলো বিলিং বা মিটার ডেটার ত্রুটি বলে মনে হচ্ছে, লিক নয়।",
            RiskType.PRESSURE_ISSUE, "পানির চাপে অস্বাভাবিকতা - যাচাই প্রয়োজন।",
            RiskType.UNUSUAL_PATTERN, "মিটার ডেটায় অস্বাভাবিক ধরন - বিশ্লেষকের পর্যালোচনা প্রয়োজন।",
            RiskType.DEMAND_SURGE, "চাহিদা বৃদ্ধি: ব্যবহার ও ইনফ্লো একসাথে বেড়েছে; লিকের সংকেত নেই।",
            RiskType.NORMAL, "কোনো অস্বাভাবিক ধরন নেই।",
            RiskType.UNCLASSIFIED, "স্বয়ংক্রিয়ভাবে শ্রেণিবদ্ধ করা যায়নি - ম্যানুয়াল পর্যালোচনা।");

    private static final Map<String, String> ACTION_BN = Map.of(
            RiskType.ACTION_METER_REVIEW, "মিটার ও বিলিং ডেটা পর্যালোচনা (ক্রু লাগবে না)",
            RiskType.ACTION_ACOUSTIC_DEMAND, "অ্যাকুস্টিক সার্ভে - খননের আগে যাচাই; চাহিদা বৃদ্ধি বিবেচনায় রাখুন",
            RiskType.ACTION_ACOUSTIC, "অ্যাকুস্টিক সার্ভে - খননের আগে যাচাই",
            RiskType.ACTION_FIELD_VERIFICATION, "প্রথমে মাঠ পর্যায়ে যাচাই; অভিযোগকারীদের ফোন করুন; খনন নয়",
            RiskType.ACTION_PRESSURE_SURVEY, "চাপ জরিপ",
            RiskType.ACTION_ANALYST_REVIEW, "বিশ্লেষক দ্বারা মিটার ডেটা পর্যালোচনা",
            RiskType.ACTION_MONITOR, "পর্যবেক্ষণ; ক্রু লাগবে না",
            RiskType.ACTION_NONE, "কোনো পদক্ষেপ নয়",
            RiskType.ACTION_MANUAL_REVIEW, "ম্যানুয়াল পর্যালোচনা");

    /** BN sentence per evidence code; {i} = i-th number token of the English evidence text. */
    private static final Map<String, String> EVIDENCE_BN = Map.ofEntries(
            Map.entry("NIGHT_FLOW_UP", "রাতের ন্যূনতম প্রবাহ {0} kL/h, {2} দিনের মধ্যমা {3}-এর তুলনায় {1} (z {4})"),
            Map.entry("NIGHT_FLOW", "রাতের ন্যূনতম প্রবাহ {0} kL/h, {2} দিনের মধ্যমা {3}-এর তুলনায় {1} (z {4})"),
            Map.entry("LOSS_UP", "আপাত ক্ষতি দৈনিক {0} kL, বেসলাইন প্রায় {1}"),
            Map.entry("APPARENT_LOSS", "আপাত ক্ষতি দৈনিক {0} kL, বেসলাইন প্রায় {1}"),
            Map.entry("LOSS_NEGATIVE", "আপাত ক্ষতি দৈনিক {0} kL: মিটারকৃত ব্যবহার ইনফ্লোর চেয়ে বেশি"),
            Map.entry("DEMAND_SURGE", "আগের দিনের তুলনায় ব্যবহার {0} এবং ইনফ্লো {1}"),
            Map.entry("CONSUMPTION_CHANGE", "আগের দিনের তুলনায় ব্যবহার {0} এবং ইনফ্লো {1}"),
            Map.entry("FEED_STALE", "চাপ সেন্সর ফিড {0} থেকে হালনাগাদ নয় (stale)"),
            Map.entry("FEED_OFFLINE", "চাপ সেন্সর ফিড {0} থেকে অফলাইন"),
            Map.entry("REPORT_CLUSTER", "{0}টি অভিযোগ, {1}টি আলাদা সমস্যা ({2}টি ডুপ্লিকেট)"),
            Map.entry("VIRAL_BURST", "সামাজিক মাধ্যমে একই ধরনের অনেক পোস্ট - একটি অভিযোগ হিসেবে গণনা"));

    private static final Pattern PLACEHOLDER = Pattern.compile("\\{(\\d+)}");

    private ExplanationTemplates() {
    }

    public static Map<String, String> render(String riskType, String action, String confidenceLevel,
                                             boolean reviewRequired, List<Evidence> evidence) {
        List<Evidence> picked = pick(evidence, 5);
        StringBuilder en = new StringBuilder(RISK_EN.getOrDefault(riskType, RISK_EN.get(RiskType.UNCLASSIFIED)));
        StringBuilder bn = new StringBuilder(RISK_BN.getOrDefault(riskType, RISK_BN.get(RiskType.UNCLASSIFIED)));
        if (!picked.isEmpty()) {
            en.append(" Evidence: ").append(String.join("; ", picked.stream().map(Evidence::text).toList())).append('.');
            bn.append(" প্রমাণ: ").append(String.join("; ", picked.stream().map(ExplanationTemplates::bangla).toList())).append('।');
        }
        en.append(" Recommended: ").append(action).append('.');
        bn.append(" সুপারিশ: ").append(ACTION_BN.getOrDefault(action, action)).append('।');
        en.append(" Confidence ").append(confidenceLevel).append(reviewRequired ? "; human review required." : ".");
        bn.append(" আস্থা: ").append(switch (confidenceLevel) {
            case "high" -> "উচ্চ";
            case "medium" -> "মাঝারি";
            default -> "নিম্ন";
        }).append(reviewRequired ? "; মানুষের পর্যালোচনা প্রয়োজন।" : "।");
        Map<String, String> out = new LinkedHashMap<>();
        out.put("en", en.toString());
        out.put("bn", bn.toString());
        return out;
    }

    static List<Evidence> pick(List<Evidence> evidence, int max) {
        List<Evidence> out = new ArrayList<>();
        for (String code : CODE_ORDER) {
            for (Evidence e : evidence) {
                if (code.equals(e.code()) && out.size() < max) {
                    out.add(e);
                    break; // one item per code keeps the text short
                }
            }
        }
        return out;
    }

    static String bangla(Evidence e) {
        String template = EVIDENCE_BN.get(e.code());
        if (template == null) {
            return e.text();
        }
        List<String> tokens = numberTokens(e.text());
        Matcher m = PLACEHOLDER.matcher(template);
        StringBuilder sb = new StringBuilder();
        while (m.find()) {
            int i = Integer.parseInt(m.group(1));
            if (i >= tokens.size()) {
                return e.text(); // shape not as expected: fall back to the evidence text itself
            }
            m.appendReplacement(sb, Matcher.quoteReplacement(tokens.get(i)));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    public static List<String> numberTokens(String text) {
        List<String> out = new ArrayList<>();
        Matcher m = NUMBER_TOKEN.matcher(text);
        while (m.find()) {
            out.add(m.group());
        }
        return out;
    }
}
