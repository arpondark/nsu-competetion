package com.shazan.NeuraHack2026.intelligence;

import com.shazan.NeuraHack2026.backend.store.DataPackLoader;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.backend.store.ScenarioReplayer;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;
import com.shazan.NeuraHack2026.intelligence.data.SnapshotLoader;
import com.shazan.NeuraHack2026.intelligence.history.HistoryGenerator;
import com.shazan.NeuraHack2026.intelligence.orchestrator.IntelligenceOrchestrator;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RoleToggles;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RunResult;
import com.shazan.NeuraHack2026.intelligence.role.EvalContext;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;

/** Loads the real Data_Pack straight from disk, no Spring or database. */
public final class TestData {

    public final IntelligenceProperties props = new IntelligenceProperties();
    public final DataStore store = new DataStore(new HistoryGenerator(props.getHistory()));
    public final ScenarioReplayer replayer = new ScenarioReplayer();

    public TestData() {
        new DataPackLoader().loadSamples(dataPack(), store);
    }

    public static Path dataPack() {
        for (String p : new String[]{"../Data_Pack", "Data_Pack", "../../Data_Pack"}) {
            Path path = Path.of(p);
            if (Files.isDirectory(path.resolve("samples"))) {
                return path;
            }
        }
        throw new IllegalStateException("Data_Pack folder not found");
    }

    public TestData replay(String... scenarios) {
        for (String s : scenarios) {
            replayer.replay(ScenarioReplayer.Scenario.parse(s), dataPack(), store);
        }
        return this;
    }

    public DataSnapshot snapshot(String now) {
        return SnapshotLoader.build(store.raw(), Instant.parse(now));
    }

    public EvalContext ctx(String now) {
        DataSnapshot s = snapshot(now);
        return new EvalContext(s.now(), s, props.getPolicyVersion());
    }

    public RunResult run(String now) {
        return run(now, new RoleToggles());
    }

    public RunResult run(String now, RoleToggles toggles) {
        return IntelligenceOrchestrator.create(props, toggles).run(snapshot(now));
    }
}
