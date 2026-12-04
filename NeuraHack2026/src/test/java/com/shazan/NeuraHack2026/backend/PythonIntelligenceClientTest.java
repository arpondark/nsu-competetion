package com.shazan.NeuraHack2026.backend;

import com.shazan.NeuraHack2026.backend.intel.PythonIntelligenceClient;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.net.InetSocketAddress;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PythonIntelligenceClientTest {
    @Test
    void boundsTheWaitWhenTheResponseBodyStallsAfterHeaders() throws Exception {
        var json = JsonMapper.builder().build();
        var releaseBody = new CountDownLatch(1);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/intelligence/run", exchange -> {
            try (exchange) {
                exchange.getRequestBody().readAllBytes();
                exchange.sendResponseHeaders(200, 1024);
                exchange.getResponseBody().write('{');
                exchange.getResponseBody().flush();
                releaseBody.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        server.start();
        try {
            String url = "http://127.0.0.1:" + server.getAddress().getPort();
            var client = new PythonIntelligenceClient(json, url, 1000, 500);
            assertThatThrownBy(() -> client.run(UUID.randomUUID(), Instant.EPOCH, json.createObjectNode(), null, List.of()))
                    .isInstanceOf(RuntimeException.class)
                    .hasMessageContaining("python_");
        } finally {
            releaseBody.countDown();
            server.stop(0);
        }
    }
}
