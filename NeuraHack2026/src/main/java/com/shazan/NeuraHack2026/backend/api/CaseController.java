package com.shazan.NeuraHack2026.backend.api;

import com.shazan.NeuraHack2026.backend.cases.CaseService;
import com.shazan.NeuraHack2026.backend.common.Roles;
import com.shazan.NeuraHack2026.backend.explain.ExplanationService;
import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.backend.persistence.CaseRepository.CaseRecord;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Case workflow (BACKEND.md section 14). X-Role names the actor written to the audit. */
@RestController
@RequestMapping("/api/v1/cases")
public class CaseController {

    public record CreateCaseRequest(@NotBlank String dmaId, String note) {
    }

    public record TransitionBody(@NotBlank String action, String crewId, String note, String resolutionCode,
                                 Boolean evidenceReviewed) {
    }

    private final CaseService cases;
    private final IntelligenceService intel;
    private final ExplanationService explanations;

    public CaseController(CaseService cases, IntelligenceService intel, ExplanationService explanations) {
        this.cases = cases;
        this.intel = intel;
        this.explanations = explanations;
    }

    @GetMapping
    public List<CaseRecord> list(@RequestParam(required = false) String status,
                                 @RequestParam(name = "dma_id", required = false) String dmaId) {
        return cases.list(status, dmaId);
    }

    @GetMapping("/{id}")
    public Map<String, Object> get(@PathVariable String id) {
        CaseRecord c = cases.get(id);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("case", c);
        out.put("latest_assessment", intel.latestFor(c.dmaId()).orElse(null));
        out.put("audit", cases.audit(id));
        return out;
    }

    @PostMapping
    public ResponseEntity<CaseRecord> create(@Valid @RequestBody CreateCaseRequest req,
                                             @RequestHeader(name = Roles.HEADER, required = false) String role) {
        return ResponseEntity.status(HttpStatus.CREATED).body(cases.create(req.dmaId(), req.note(), Roles.resolve(role)));
    }

    @PostMapping("/{id}/transition")
    public CaseRecord transition(@PathVariable String id, @Valid @RequestBody TransitionBody body,
                                 @RequestHeader(name = Roles.HEADER, required = false) String role) {
        return cases.transition(id, new CaseService.TransitionRequest(body.action(), body.crewId(), body.note(),
                body.resolutionCode(), body.evidenceReviewed()), Roles.resolve(role));
    }

    @GetMapping("/{id}/explanation")
    public Map<String, Object> explanation(@PathVariable String id, @RequestParam(defaultValue = "en") String lang) {
        return explanations.explain(cases.get(id).dmaId(), lang);
    }

    @GetMapping(value = "/audit/export", produces = "text/csv")
    public ResponseEntity<String> exportAudit() {
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=case_audit.csv")
                .contentType(MediaType.parseMediaType("text/csv; charset=UTF-8"))
                .body(cases.auditCsv());
    }
}
