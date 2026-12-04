package com.shazan.NeuraHack2026.backend.ingest;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Minimal RFC 4180 CSV reader (quotes, escaped quotes, CRLF, BOM). Blank lines are skipped. */
public final class CsvParser {

    public record Row(int lineNumber, Map<String, String> values, String raw, int fieldCount) {
        public String get(String column) {
            return values.get(column);
        }
    }

    public record Table(List<String> header, List<Row> rows) {
    }

    private CsvParser() {
    }

    public static Table parse(InputStream in) throws IOException {
        BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        List<String> header = null;
        List<Row> rows = new ArrayList<>();
        String line;
        int lineNo = 0;
        StringBuilder pending = null;
        int pendingStart = 0;
        while ((line = reader.readLine()) != null) {
            lineNo++;
            if (lineNo == 1 && !line.isEmpty() && line.charAt(0) == '﻿') {
                line = line.substring(1);
            }
            if (pending != null) {
                pending.append('\n').append(line);
                line = pending.toString();
            } else {
                pendingStart = lineNo;
            }
            if (countQuotes(line) % 2 == 1) { // quoted field spans lines
                pending = new StringBuilder(line);
                continue;
            }
            pending = null;
            if (line.isBlank()) {
                continue;
            }
            List<String> fields = split(line);
            if (header == null) {
                header = fields.stream().map(String::trim).toList();
                continue;
            }
            Map<String, String> values = new LinkedHashMap<>();
            for (int i = 0; i < header.size(); i++) {
                values.put(header.get(i), i < fields.size() ? fields.get(i) : null);
            }
            rows.add(new Row(pendingStart, values, line, fields.size()));
        }
        return new Table(header == null ? List.of() : header, rows);
    }

    private static int countQuotes(String s) {
        int n = 0;
        for (int i = 0; i < s.length(); i++) {
            if (s.charAt(i) == '"') {
                n++;
            }
        }
        return n;
    }

    static List<String> split(String line) {
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (quoted) {
                if (c == '"') {
                    if (i + 1 < line.length() && line.charAt(i + 1) == '"') {
                        cur.append('"');
                        i++;
                    } else {
                        quoted = false;
                    }
                } else {
                    cur.append(c);
                }
            } else if (c == '"') {
                quoted = true;
            } else if (c == ',') {
                out.add(cur.toString());
                cur.setLength(0);
            } else {
                cur.append(c);
            }
        }
        out.add(cur.toString());
        return out;
    }
}
