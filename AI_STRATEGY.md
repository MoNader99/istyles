# AI strategy

Principles: pretrained models only; providers behind `AiProvider` (apps/api/src/ai/provider.ts); app fully works with `AI_PROVIDER=mock`;
mock outputs flagged (`isMock`, `X-IStyles-Synthetic: mock`, visible banner); body photos never leave the machine without
`BODY_PHOTO_EXTERNAL_AI` consent (enforced in TryOnService). Try-on = visual preview, never a fit guarantee (FIT_DISCLAIMER).

## Providers
| Provider | Status | Notes |
|---|---|---|
| mock | done | deterministic image ops + rule stylist; labeled mock |
| local (services/ai FastAPI, loopback only) | done (opt-in `AI_PROVIDER=local` + `scripts/ai.sh start`) | garment heuristics + catalog image; try-on = FASHN VTON v1.5 (Apache-2.0 path only) |
| Anthropic API | not enabled | needs a separately purchased API key; Claude subscription ≠ API credits; Claude cannot generate photographic try-on images. Suitable later for garment attribute tagging / stylist text, garments only unless consent. |
| external image-gen | not enabled | future, requires approval + consent |

## Hardware budget (M5, 16 GB unified)
One heavy workload at a time. Target ≤ 6 GB resident for any model so simulator + API + DB still fit.

## License review (2026-12-23; re-verify before any public launch)
| Model | Use | Code / weights license | Commercial | Decision |
|---|---|---|---|---|
| FASHN VTON v1.5 (~1B params, ~2 GB, 576x864) | try-on | Apache-2.0 / Apache-2.0; DWPose + YOLOX Apache-2.0 | yes (see parser note) | **adopted** (flat-lay garments only) |
| FASHN Human Parser (SegFormer) | try-on masking | NVIDIA Source Code License: non-commercial only (§3.3) | NO | **not installed**; replaced by a stub, see below |
| Leffa | try-on | MIT / MIT; base checkpoints unverified | unverified | backup only |
| CatVTON, IDM-VTON, OOTDiffusion, FitDiT, VITON-HD | try-on | CC BY-NC(-SA) | NO | rejected for product use |
| OmniTry / catvton-flux | try-on | needs FLUX.1-Fill-dev (non-commercial) / CC BY-NC | NO | rejected |
| BiRefNet (original ZhengPeng7 weights) | background removal | MIT | yes | candidate |
| RMBG-2.0 (Bria) | background removal | CC BY-NC 4.0 | NO | rejected |
| MediaPipe Pose | body landmarks | Apache-2.0 | yes | candidate for measurement estimation (future) |
| MakeHuman base mesh, targets, rig (via MPFB2 / anny data) | mannequin body (no AI) | CC0 1.0 (assets); tools not shipped | yes | **adopted** (`packages/mannequin`, built by `tools/mannequin/build.py`) |
| three.js r188 | mannequin viewer | MIT | yes | **adopted** |

Sources: github.com/fashn-AI/fashn-vton-1.5, huggingface.co/fashn-ai/fashn-vton-1.5, huggingface.co/franciszzj/Leffa,
github.com/XQ0820/open-virtual-try-on-models (third-party vendor list, used only as an index), BiRefNet HF mirrors citing ZhengPeng7/BiRefNet.
Training-data provenance of these models is not documented; legal review recommended before Stage 3.

## Try-on: how the licence issue is handled
Upstream FASHN always loads the NVIDIA-licensed human parser. With `garment_photo_type="flat-lay"` and
`segmentation_free=True`, its output is computed and then discarded (verified in vendor code @194a30d).
`services/ai/istyles_ai/tryon.py` therefore:
1. Injects a clean-room `fashn_human_parser` stub with its own minimal label vocabulary. The NC package and weights are never installed.
2. Overrides `_setup_hp_model` so no parser is ever constructed (tested).
3. Allows flat-lay mode only. "Model" garment photos need a commercially licensed parser first.
4. Patches RoPE on MPS: computed in float64 on the CPU, then moved (same numbers as upstream; MPS has no float64).
5. Opts into bf16 on MPS (upstream uses bf16 only on CUDA).
Category mapping: tops and outerwear → tops, bottoms → bottoms, dresses → one-pieces. Activewear, modest wear and
sleepwear are ambiguous, so they are rejected (not guessed). The API rejects them before charging a credit.
The vendor code is pinned at commit 194a30d, cloned into `services/ai/vendor/` (git-ignored). Weights are in `services/ai/weights/` (2.1 GB).
Legal review is still recommended before any commercial launch.

## Benchmarks (real runs, M5 16 GB, torch 2.16.0, vendor example images, 2026-12-23)
| Device / dtype | Steps | Time per image | Peak RSS | MPS driver mem | Quality |
|---|---|---|---|---|---|
| MPS fp32 | 20 | 194.6 s | 7.9 GB | 7.56 GB | garment transferred, identity and pose kept; logo text garbled |
| MPS fp32 | 30 | 302.1 s | 7.9 GB | 7.56 GB | no visible gain over 20 |
| **MPS bf16 (adopted)** | 20 | **63.4 s** | 7.5 GB | 6.54 GB | visually equivalent to fp32 |
| end to end through API + job queue + encryption | 20 | 63–70 s | | | |
Model load takes about 8 s. The service keeps one model resident (lazy load). Re-run with `bench/bench_tryon.py`.
Consequences: about 1 minute per preview is acceptable for a private MVP, but not for scale (Stage 3+ needs a GPU server).
It exceeds the 6 GB target, so do not run try-on while an emulator or simulator is running.
A timed-out API job cannot interrupt a running diffusion loop. The service semaphore keeps runs serial.
