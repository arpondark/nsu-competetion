package com.shazan.NeuraHack2026.intelligence.role.reports;

import com.shazan.NeuraHack2026.intelligence.data.Records.Landmark;

import java.text.Normalizer;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Normalises Bangla / English / Banglish report text: lowercase, Bangla digits, gazetteer aliases
 * replaced (and remembered), tokens mapped to shared concepts, stop words dropped.
 */
public class TextNormalizer {

    private static final Pattern TOKEN = Pattern.compile("[\\p{L}\\p{M}\\p{N}]+");

    private static final Map<String, String> CONCEPTS = new HashMap<>();
    private static final Set<String> STOP_WORDS = new HashSet<>();
    private static final Set<String> BANGLISH_MARKERS = Set.of("e", "pani", "kom", "nai", "matro", "ase", "na");

    static {
        concept("water", "পানি", "পানির", "pani", "water", "jol", "জল");
        concept("none", "নেই", "না", "নাই", "nai", "no", "dry", "nei", "none");
        concept("pressure", "চাপ", "chap", "pressure");
        concept("low", "কম", "kom", "low", "trickle", "weak");
        concept("very", "একদম", "খুব", "ekdom", "khub", "very");
        for (String s : List.of("e", "a", "the", "in", "near", "line", "wasa", "help", "এ", "at", "is", "of", "on", "road")) {
            STOP_WORDS.add(base(s));
        }
    }

    private static void concept(String concept, String... words) {
        for (String w : words) {
            CONCEPTS.put(base(w), concept);
        }
    }

    private record Alias(String norm, String landmarkId, String dmaId, Pattern pattern) {
    }

    /** Result of normalising one text. */
    public record Normalized(String base, Set<String> landmarkIds, Set<String> leftoverTokens,
                             Map<String, Integer> concepts) {
    }

    private final List<Alias> aliases;
    private final Map<String, String> landmarkDma;
    private final Map<String, Set<String>> ambiguousTerms;

    public TextNormalizer(List<Landmark> landmarks) {
        List<Alias> list = new ArrayList<>();
        Map<String, String> lmDma = new HashMap<>();
        Map<String, Set<String>> firstWords = new HashMap<>();
        for (Landmark lm : landmarks) {
            lmDma.put(lm.landmarkId(), lm.dmaId());
            Set<String> names = new LinkedHashSet<>(lm.aliases());
            names.add(lm.landmark());
            for (String a : names) {
                String n = base(a).trim();
                if (n.isEmpty()) {
                    continue;
                }
                list.add(new Alias(n, lm.landmarkId(), lm.dmaId(), aliasPattern(n)));
                String first = n.split("[\\s\\-]+")[0];
                firstWords.computeIfAbsent(first, k -> new HashSet<>()).add(lm.dmaId());
            }
        }
        list.sort(Comparator.comparingInt((Alias a) -> a.norm().length()).reversed());
        this.aliases = List.copyOf(list);
        this.landmarkDma = Map.copyOf(lmDma);
        Map<String, Set<String>> amb = new HashMap<>();
        firstWords.forEach((w, dmas) -> {
            if (dmas.size() > 1) {
                amb.put(w, Set.copyOf(dmas));
            }
        });
        this.ambiguousTerms = Map.copyOf(amb);
    }

    /** Latin aliases need word boundaries; Bangla aliases take suffixes (বেড়িবাধে), so match as substrings. */
    private static Pattern aliasPattern(String alias) {
        boolean latin = alias.chars().noneMatch(TextNormalizer::isBangla);
        String q = Pattern.quote(alias);
        return latin ? Pattern.compile("(?<![\\p{L}\\p{N}])" + q + "(?![\\p{L}\\p{N}])") : Pattern.compile(q);
    }

    /** NFC, lowercase, Bangla digits to ASCII. */
    public static String base(String s) {
        if (s == null) {
            return "";
        }
        String n = Normalizer.normalize(s, Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
        StringBuilder sb = new StringBuilder(n.length());
        for (char c : n.toCharArray()) {
            sb.append(c >= '০' && c <= '৯' ? (char) ('0' + (c - '০')) : c);
        }
        return sb.toString();
    }

    public Normalized normalize(String text) {
        String s = base(text);
        Set<String> found = new LinkedHashSet<>();
        for (Alias a : aliases) {
            Matcher m = a.pattern().matcher(s);
            if (m.find()) {
                found.add(a.landmarkId());
                s = m.replaceAll(" ");
            }
        }
        Set<String> leftovers = new LinkedHashSet<>();
        Map<String, Integer> concepts = new TreeMap<>();
        Matcher t = TOKEN.matcher(s);
        while (t.find()) {
            String tok = t.group();
            if (tok.chars().allMatch(c -> Character.getType(c) == Character.NON_SPACING_MARK
                    || Character.getType(c) == Character.COMBINING_SPACING_MARK)) {
                continue; // vowel signs left over after alias removal
            }
            leftovers.add(tok);
            if (STOP_WORDS.contains(tok)) {
                continue;
            }
            concepts.merge(CONCEPTS.getOrDefault(tok, tok), 1, Integer::sum);
        }
        return new Normalized(s, found, leftovers, concepts);
    }

    /** Landmark ids whose aliases occur in {@code text}. */
    public Set<String> matchLandmarks(String text) {
        return text == null || text.isBlank() ? Set.of() : normalize(text).landmarkIds();
    }

    public String dmaOfLandmark(String landmarkId) {
        return landmarkDma.get(landmarkId);
    }

    /** Leftover tokens such as a bare "Mirpur" that could mean more than one DMA. */
    public Set<String> ambiguousCandidates(Normalized n) {
        Set<String> c = new TreeSet<>();
        for (String tok : n.leftoverTokens()) {
            for (var e : ambiguousTerms.entrySet()) {
                String term = e.getKey();
                // Bangla takes suffixes (মিরপুরে), so a Bangla term also matches as a prefix.
                boolean bangla = term.chars().anyMatch(TextNormalizer::isBangla);
                if (tok.equals(term) || (bangla && tok.startsWith(term))) {
                    c.addAll(e.getValue());
                }
            }
        }
        return c;
    }

    /** More Bangla letters than Latin -> bn; Latin with Banglish markers -> banglish; else en. */
    public static String detectLanguage(String text) {
        String s = base(text);
        long bangla = s.chars().filter(c -> isBangla(c) && Character.isLetter(c)).count();
        long latin = s.chars().filter(c -> c >= 'a' && c <= 'z').count();
        if (bangla > latin) {
            return "bn";
        }
        Matcher t = TOKEN.matcher(s);
        while (t.find()) {
            if (BANGLISH_MARKERS.contains(t.group())) {
                return "banglish";
            }
        }
        return "en";
    }

    static boolean isBangla(int c) {
        return c >= 0x0980 && c <= 0x09FF;
    }

    public static double cosine(Map<String, Integer> a, Map<String, Integer> b) {
        if (a.isEmpty() || b.isEmpty()) {
            return 0;
        }
        double dot = 0;
        for (var e : a.entrySet()) {
            Integer o = b.get(e.getKey());
            if (o != null) {
                dot += e.getValue() * o;
            }
        }
        double na = Math.sqrt(a.values().stream().mapToDouble(v -> v * v).sum());
        double nb = Math.sqrt(b.values().stream().mapToDouble(v -> v * v).sum());
        return dot / (na * nb);
    }
}
