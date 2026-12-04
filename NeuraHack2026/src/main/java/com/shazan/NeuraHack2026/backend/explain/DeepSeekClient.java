package com.shazan.NeuraHack2026.backend.explain;

import com.shazan.NeuraHack2026.backend.config.AppProperties;
import org.springframework.ai.chat.messages.SystemMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.deepseek.DeepSeekChatModel;
import org.springframework.ai.deepseek.DeepSeekChatOptions;
import org.springframework.ai.deepseek.api.DeepSeekApi;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/**
 * Thin wrapper over the Spring AI DeepSeek chat model. The model is built only when
 * DEEPSEEK_API_KEY is set (from the environment or the .env file); otherwise {@link #enabled()} is
 * false and explanations stay template-only. The key is never logged.
 */
@Component
public class DeepSeekClient {

    private final AppProperties.DeepSeek cfg;
    private final DeepSeekChatModel model;

    public DeepSeekClient(AppProperties app) {
        this.cfg = app.getDeepseek();
        if (cfg.enabled()) {
            DeepSeekApi api = DeepSeekApi.builder().baseUrl(cfg.getBaseUrl()).apiKey(cfg.getApiKey()).build();
            this.model = DeepSeekChatModel.builder().deepSeekApi(api)
                    .options(DeepSeekChatOptions.builder().model(cfg.getModel()).temperature(0.2).build())
                    .build();
        } else {
            this.model = null;
        }
    }

    public boolean enabled() {
        return model != null;
    }

    public long timeoutMs() {
        return cfg.getTimeoutMs();
    }

    public String model() {
        return cfg.getModel();
    }

    /** Blocking call with the configured timeout. */
    public String complete(String system, String user) throws Exception {
        if (model == null) {
            throw new IllegalStateException("DEEPSEEK_API_KEY not set");
        }
        CompletableFuture<String> call = CompletableFuture.supplyAsync(() -> model.call(new Prompt(List.of(
                new SystemMessage(system), new UserMessage(user)))).getResult().getOutput().getText());
        try {
            return call.get(cfg.getTimeoutMs(), TimeUnit.MILLISECONDS);
        } catch (java.util.concurrent.TimeoutException e) {
            call.cancel(true); // do not keep a slow request running in the background
            throw e;
        }
    }
}
