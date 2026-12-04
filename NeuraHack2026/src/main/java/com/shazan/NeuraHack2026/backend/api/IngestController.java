package com.shazan.NeuraHack2026.backend.api;

import com.shazan.NeuraHack2026.backend.common.ApiException;
import com.shazan.NeuraHack2026.backend.ingest.CustomScenarios;
import com.shazan.NeuraHack2026.backend.ingest.IngestService;
import com.shazan.NeuraHack2026.backend.persistence.IngestLogRepository;
import com.shazan.NeuraHack2026.backend.store.ScenarioReplayer;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.time.Instant;
import java.util.ArrayList;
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

    /** Organiser scenarios A-E, then the operator's uploaded scenarios (custom = true). */
    @GetMapping("/scenarios")
    public List<ScenarioInfo> scenarios() {
        List<ScenarioInfo> out = new ArrayList<>(Arrays.stream(ScenarioReplayer.Scenario.values())
                .filter(scenario -> scenario != ScenarioReplayer.Scenario.HOLDOUT)
                .map(scenario -> new ScenarioInfo(scenario.name(), scenario.title, scenario.description,
                        scenario.affectedDmaIds, false, scenario.files.stream().map(f -> f[0]).toList(), null))
                .toList());
        ingest.customScenarios().forEach(c -> out.add(info(c)));
        return out;
    }

    /** Upload a scenario bundle (one or more Data_Pack-format files) to replay later from the console. */
    @PostMapping(value = "/scenarios", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ScenarioInfo uploadScenario(@RequestParam("files") List<MultipartFile> files,
                                       @RequestParam(required = false) String title,
                                       @RequestParam(required = false) String description,
                                       @RequestParam(required = false) Instant now) {
        return info(ingest.addCustomScenario(files, title, description, now));
    }

    @DeleteMapping("/scenarios/{id}")
    public Map<String, Object> deleteScenario(@PathVariable String id) {
        if (!CustomScenarios.isCustom(id) || !ingest.deleteCustomScenario(id)) {
            throw ApiException.notFound("uploaded scenario", id);
        }
        return Map.of("deleted", id);
    }

    private static ScenarioInfo info(CustomScenarios.Custom c) {
        String desc = !c.description().isBlank() ? c.description()
                : "Uploaded " + c.files().size() + " file(s): "
                + String.join(", ", c.files().stream().map(f -> f.name() + " (" + f.entity().replace('_', ' ') + ")").toList());
        return new ScenarioInfo(c.id(), c.title(), desc, c.affectedDmaIds(), true,
                c.files().stream().map(CustomScenarios.StoredFile::name).toList(), c.createdAt());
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

    public record ScenarioInfo(String id, String title, String description, List<String> affectedDmaIds,
                               boolean custom, List<String> files, Instant uploadedAt) {}
}
