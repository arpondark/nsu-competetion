package com.shazan.NeuraHack2026.backend.config;

import lombok.Data;

import java.util.ArrayList;
import java.util.List;

/** Backend settings ({@code app.*}); values come from environment variables or the .env file. */
@Data
public class AppProperties {

    /** Folder that contains samples/, scenarios/ and schemas/. Mounted read-only at /data in Docker. */
    private String dataPackDir = "../Data_Pack";
    private String simClockDefault = "2025-12-01T18:00:00Z";
    private long uploadMaxBytes = 5 * 1024 * 1024;
    /** true = always start from the Data_Pack samples (old behaviour); false = restore from the DB if it has data. */
    private boolean reloadSamplesOnStartup = false;
    private List<String> corsOrigins = new ArrayList<>(List.of("http://localhost:3000"));
    private DeepSeek deepseek = new DeepSeek();

    @Data
    public static class DeepSeek {
        /** Empty = LLM rewording off; template explanations are used. Never logged. */
        private String apiKey = "";
        private String baseUrl = "https://api.deepseek.com";
        private String model = "deepseek-chat";
        private long timeoutMs = 15000;

        public boolean enabled() {
            return apiKey != null && !apiKey.isBlank();
        }

        @Override
        public String toString() {
            return "DeepSeek(baseUrl=" + baseUrl + ", model=" + model + ", enabled=" + enabled() + ")";
        }
    }
}
