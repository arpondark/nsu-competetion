package com.shazan.NeuraHack2026.backend.api;

import com.shazan.NeuraHack2026.backend.ingest.IngestService;
import com.shazan.NeuraHack2026.backend.persistence.IngestLogRepository;
import com.shazan.NeuraHack2026.backend.store.ScenarioReplayer;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Upload, scenario replay, reset and the reject log. */
@RestController
@RequestMapping("/api/v1/ingest")
public class IngestController {

    private final IngestService ingest;
    private final IngestLogRepository log;

    public IngestController(IngestService ingest, IngestLogRepository log) {
        this.ingest = ingest;
        this.log = log;
    }

    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public List<Map<String, Object>> upload(@RequestParam("files") List<MultipartFile> files) {
        return ingest.upload(files);
    }

    @GetMapping("/scenarios")
    public List<ScenarioInfo> scenarios() {
        return Arrays.stream(ScenarioReplayer.Scenario.values())
                .filter(scenario -> scenario != ScenarioReplayer.Scenario.HOLDOUT)
                .map(scenario -> new ScenarioInfo(
                        scenario.name(), scenario.title, scenario.description, scenario.affectedDmaIds))
                .toList();
    }

    @PostMapping("/scenario/{id}")
    public Map<String, Object> replay(@PathVariable String id, @RequestParam(required = false) Instant now) {
        return ingest.replay(id, now);
    }

    @PostMapping("/reset")
    public Map<String, Object> reset() {
        return ingest.reset();
    }

    @GetMapping("/rejects")
    public List<Map<String, Object>> rejects(@RequestParam(name = "batch_id", required = false) UUID batchId) {
        return log.rejects(batchId);
    }

    @GetMapping("/batches")
    public List<Map<String, Object>> batches() {
        return log.batches();
    }

    public record ScenarioInfo(String id, String title, String description, List<String> affectedDmaIds) {}
}
