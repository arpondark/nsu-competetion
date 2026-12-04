package com.shazan.NeuraHack2026.backend.observability;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.AppenderBase;
import org.slf4j.LoggerFactory;
import org.slf4j.event.KeyValuePair;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.*;

/**
 * In-memory feed of the platform's structured events (the same lines Loki stores), so the operator
 * console can show "what just happened" live while a scenario replays or a file is uploaded.
 *
 * Every log line that carries an {@code event} key is kept, plus any WARN/ERROR line. Per-request
 * access logs ({@code http_request}) are skipped. A ring buffer keeps the last {@value #CAPACITY}.
 */
@Component
public class ActivityLog {

    public static final int CAPACITY = 3000;
    private static final Set<String> SKIP = Set.of("http_request");

    /** One entry. {@code seq} grows by one per entry, so clients poll with {@code after=<last seq>}. */
    public record Entry(long seq, Instant time, String level, String event, String logger, String message,
                        Map<String, Object> fields) {
    }

    private final ArrayDeque<Entry> buffer = new ArrayDeque<>(CAPACITY);
    private long seq;

    public ActivityLog() {
        LoggerContext ctx = (LoggerContext) LoggerFactory.getILoggerFactory();
        Appender appender = new Appender(this);
        appender.setContext(ctx);
        appender.setName("activity-log");
        appender.start();
        Logger root = ctx.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        root.detachAppender("activity-log");
        root.addAppender(appender);
    }

    public synchronized long latestSeq() {
        return seq;
    }

    /** Entries with seq greater than {@code after}, oldest first, at most {@code limit}. */
    public synchronized List<Entry> after(long after, int limit) {
        List<Entry> out = new ArrayList<>();
        for (Entry e : buffer) {
            if (e.seq() > after) {
                out.add(e);
            }
        }
        return out.size() > limit ? out.subList(out.size() - limit, out.size()) : out;
    }

    synchronized void add(ILoggingEvent ev) {
        String event = null;
        Map<String, Object> fields = new LinkedHashMap<>();
        List<KeyValuePair> kvs = ev.getKeyValuePairs();
        if (kvs != null) {
            for (KeyValuePair kv : kvs) {
                if ("event".equals(kv.key)) {
                    event = String.valueOf(kv.value);
                } else {
                    fields.put(kv.key, kv.value == null ? null : String.valueOf(kv.value));
                }
            }
        }
        boolean warn = ev.getLevel().isGreaterOrEqual(Level.WARN);
        if ((event == null && !warn) || (event != null && SKIP.contains(event))) {
            return;
        }
        if (buffer.size() >= CAPACITY) {
            buffer.removeFirst();
        }
        String logger = ev.getLoggerName();
        int dot = logger.lastIndexOf('.');
        buffer.addLast(new Entry(++seq, Instant.ofEpochMilli(ev.getTimeStamp()), ev.getLevel().toString(),
                event != null ? event : (warn ? ev.getLevel().toString().toLowerCase(Locale.ROOT) : "log"),
                dot >= 0 ? logger.substring(dot + 1) : logger, ev.getFormattedMessage(), fields));
    }

    private static final class Appender extends AppenderBase<ILoggingEvent> {
        private final ActivityLog log;

        Appender(ActivityLog log) {
            this.log = log;
        }

        @Override
        protected void append(ILoggingEvent e) {
            log.add(e);
        }
    }
}
