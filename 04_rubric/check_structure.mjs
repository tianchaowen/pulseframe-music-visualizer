import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');

const requiredFiles = [
  '01_requirements/PRD.md',
  '02_inputs/audio_visual_spec.md',
  '02_inputs/demo_synth_tracks.json',
  '02_inputs/presets_spec.json',
  '02_inputs/wireframe_studio.svg',
  '03_reference_app/Dockerfile',
  '03_reference_app/README.md',
  '03_reference_app/index.html',
  '03_reference_app/package.json',
  '03_reference_app/package-lock.json',
  '03_reference_app/playwright.config.ts',
  '03_reference_app/req_mapping.md',
  '03_reference_app/tsconfig.json',
  '03_reference_app/vite.config.ts',
  '03_reference_app/src/audio/analyzer.ts',
  '03_reference_app/src/audio/synthEngine.ts',
  '03_reference_app/src/data/demo_synth_tracks.json',
  '03_reference_app/src/data/presets_spec.json',
  '03_reference_app/src/main.ts',
  '03_reference_app/src/recording/recorder.ts',
  '03_reference_app/src/state/exposure.ts',
  '03_reference_app/src/styles.css',
  '03_reference_app/src/types.ts',
  '03_reference_app/src/visuals/renderer.ts',
  '04_rubric/rubric.md',
  '04_rubric/rubric.json',
  '04_rubric/check_structure.mjs',
  '04_rubric/verify.spec.ts',
  '04_rubric/evidence/playwright-report.json',
  '04_rubric/evidence/console-errors.log',
  '04_rubric/evidence/01_neon_ring_1280x720.png',
  '04_rubric/evidence/02_mirrored_bars_1280x720.png',
  '04_rubric/evidence/03_particle_nebula_1280x720.png',
  '04_rubric/evidence/04_portrait_9x16_recording_1280x720.png',
  '05_provenance/LICENSE',
  '05_provenance/SOURCES.md',
  '05_provenance/UNIQUENESS.md',
  '05_provenance/SHA256SUMS'
];

const requiredDirs = [
  '01_requirements',
  '02_inputs',
  '03_reference_app',
  '04_rubric',
  '05_provenance'
];

const missingDirs = requiredDirs.filter((item) => !existsSync(path.join(repoRoot, item)));
const missingFiles = requiredFiles.filter((item) => !existsSync(path.join(repoRoot, item)));

if (missingDirs.length || missingFiles.length) {
  console.error('PulseFrame deliverable structure: INCOMPLETE');
  if (missingDirs.length) {
    console.error(`Missing directories (${missingDirs.length}):`);
    for (const item of missingDirs) console.error(`  - ${item}/`);
  }
  if (missingFiles.length) {
    console.error(`Missing files (${missingFiles.length}):`);
    for (const item of missingFiles) console.error(`  - ${item}`);
  }
  process.exitCode = 1;
} else {
  console.log(`PulseFrame deliverable structure: COMPLETE (${requiredDirs.length} directories, ${requiredFiles.length} required files).`);
}
