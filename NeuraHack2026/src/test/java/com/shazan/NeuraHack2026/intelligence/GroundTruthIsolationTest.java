package com.shazan.NeuraHack2026.intelligence;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/** The engine must never read ground_truth_tag, and never use the system clock. */
class GroundTruthIsolationTest {

    private static final Path ENGINE = Path.of("src/main/java/com/shazan/NeuraHack2026/intelligence");

    private List<Path> engineSources() throws IOException {
        try (Stream<Path> s = Files.walk(ENGINE)) {
            return s.filter(p -> p.toString().endsWith(".java")).toList();
        }
    }

    @Test
    void noModuleMentionsGroundTruth() throws IOException {
        Pattern p = Pattern.compile("ground_?truth", Pattern.CASE_INSENSITIVE);
        for (Path f : engineSources()) {
            assertThat(p.matcher(Files.readString(f)).find()).as(f.toString()).isFalse();
        }
    }

    @Test
    void noSystemTimeInEngine() throws IOException {
        Pattern p = Pattern.compile("Instant\\.now\\(|LocalDate(Time)?\\.now\\(|System\\.currentTimeMillis|Clock\\.system");
        for (Path f : engineSources()) {
            assertThat(p.matcher(Files.readString(f)).find()).as(f.toString()).isFalse();
        }
    }
}
