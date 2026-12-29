import { createRoot } from "react-dom/client";
import { Board } from "../src/board/Board";
import { sampleGitHub, sampleRepo, samplePickups, sampleTargets } from "../src/board/sample";

const sample = sampleGitHub();
createRoot(document.getElementById("app")!).render(
  <Board
    repo={sampleRepo}
    repos={[sampleRepo]}
    github={sample}
    queue={samplePickups(sample)}
    targets={sampleTargets}
    showGraphExample={document.getElementById("app")?.dataset.view === "bubble"}
    sampleTeam={sample.team}
    onSelect={() => {}}
    visible
  />,
);
