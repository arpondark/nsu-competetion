package com.shazan.NeuraHack2026.backend.config;

import com.shazan.NeuraHack2026.backend.intel.FailableFusionEngine;
import com.shazan.NeuraHack2026.backend.store.DataPackLoader;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.backend.store.ScenarioReplayer;
import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import com.shazan.NeuraHack2026.intelligence.history.HistoryGenerator;
import com.shazan.NeuraHack2026.intelligence.orchestrator.IntelligenceOrchestrator;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RoleToggles;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.time.Instant;

/**
 * Wires the plain-Java engine and data classes into Spring. The engine itself has no Spring
 * annotations, so it stays unit-testable without a context or a database.
 */
@Configuration
public class BackendConfig {

    @Bean
    @ConfigurationProperties("app")
    public AppProperties appProperties() {
        return new AppProperties();
    }

    @Bean
    @ConfigurationProperties("intelligence")
    public IntelligenceProperties intelligenceProperties() {
        return new IntelligenceProperties();
    }

    @Bean
    public SimulatedClock simulatedClock(AppProperties app) {
        return new SimulatedClock(Instant.parse(app.getSimClockDefault()));
    }

    @Bean
    public RoleToggles roleToggles() {
        return new RoleToggles();
    }

    @Bean
    public DataStore dataStore(IntelligenceProperties props) {
        return new DataStore(new HistoryGenerator(props.getHistory()));
    }

    @Bean
    public DataPackLoader dataPackLoader() {
        return new DataPackLoader();
    }

    @Bean
    public ScenarioReplayer scenarioReplayer() {
        return new ScenarioReplayer();
    }

    @Bean
    public FailableFusionEngine fusionEngine(IntelligenceProperties props) {
        return new FailableFusionEngine(props);
    }

    @Bean
    public IntelligenceOrchestrator intelligenceOrchestrator(IntelligenceProperties props, RoleToggles toggles,
                                                             FailableFusionEngine fusion) {
        return IntelligenceOrchestrator.create(props, toggles, fusion);
    }

    @Bean
    public WebMvcConfigurer corsConfigurer(AppProperties app) {
        return new WebMvcConfigurer() {
            @Override
            public void addCorsMappings(CorsRegistry registry) {
                registry.addMapping("/api/**").allowedOrigins(app.getCorsOrigins().toArray(String[]::new))
                        .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS").allowedHeaders("*");
            }
        };
    }
}
