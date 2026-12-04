package com.shazan.NeuraHack2026.backend.explain;

import com.shazan.NeuraHack2026.intelligence.explain.ExplanationTemplates;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Guards LLM text: every number in it must already appear in the evidence / template (Bangla digits
 * converted, compared at 1 decimal), and none of the banned words may appear.
 */
public final class NumberGuard {

    private static final Pattern NUMBER = Pattern.compile("\\d+(?:\\.\\d+)?");

    public record Verdict(boolean ok, String reason) {
    }

    private NumberGuard() {
    }

    public static String asciiDigits(String s) {
        StringBuilder sb = new StringBuilder(s.length());
        for (char c : s.toCharArray()) {
            sb.append(c >= '০' && c <= '৯' ? (char) ('0' + (c - '০')) : c);
        }
        return sb.toString();
    }

    public static Set<String> numbers(String text) {
        Set<String> out = new HashSet<>();
        Matcher m = NUMBER.matcher(asciiDigits(text));
        while (m.find()) {
            out.add(norm(m.group()));
        }
        return out;
    }

    private static String norm(String n) {
        double d = Math.round(Double.parseDouble(n) * 10.0) / 10.0;
        return d == Math.rint(d) ? String.valueOf((long) d) : String.valueOf(d);
    }

    public static Verdict check(String llmText, Collection<String> allowedSources) {
        if (llmText == null || llmText.isBlank()) {
            return new Verdict(false, "empty LLM response");
        }
        Set<String> allowed = new HashSet<>();
        allowedSources.forEach(s -> allowed.addAll(numbers(s)));
        for (String n : numbers(llmText)) {
            if (!allowed.contains(n)) {
                return new Verdict(false, "LLM text contains a number not in the evidence: " + n);
            }
        }
        String lower = llmText.toLowerCase(Locale.ROOT);
        for (String banned : ExplanationTemplates.BANNED_WORDS) {
            if (lower.contains(banned)) {
                return new Verdict(false, "LLM text uses banned wording: " + banned);
            }
        }
        return new Verdict(true, null);
    }
}
