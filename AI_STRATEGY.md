# AI strategy

Principles: pretrained models only; providers behind `AiProvider` (apps/api/src/ai/provider.ts); app fully works with `AI_PROVIDER=mock`;
mock outputs flagged (`isMock`, `X-IStyles-Synthetic: mock`, visible banner); body photos never leave the machine without
`BODY_PHOTO_EXTERNAL_AI` consent (enforced in TryOnService). Try-on = visual preview, never a fit guarantee (FIT_DISCLAIMER).

## Providers
| Provider | Status | Notes |
|---|---|---|
| mock | done | deterministic image ops + rule stylist; labeled mock |
| local (services/ai FastAPI, loopback only) | in progress | garment analysis/catalog, try-on candidate below |
| Anthropic API | not enabled | needs a separately purchased API key; Claude subscription ≠ API credits; Claude cannot generate photographic try-on images. Suitable later for garment attribute tagging / stylist text, garments only unless consent. |
| external image-gen | not enabled | future, requires approval + consent |

## Hardware budget (M5, 16 GB unified)
One heavy workload at a time. Target ≤ 6 GB resident for any model so simulator + API + DB still fit.

## License review (2026-12-23; re-verify before any public launch)
| Model | Use | Code / weights license | Commercial | Decision |
|---|---|---|---|---|
| FASHN VTON v1.5 (~1B params, ~2 GB bf16, 576x864) | try-on | Apache-2.0 / Apache-2.0; deps DWPose Apache-2.0, YOLOX Apache-2.0, FASHN human parser (license TBC) | yes (pending parser check) | primary candidate; MPS support undocumented → benchmark |
| Leffa | try-on | MIT / MIT; base checkpoints unverified | unverified | backup only |
| CatVTON, IDM-VTON, OOTDiffusion, FitDiT, VITON-HD | try-on | CC BY-NC(-SA) | NO | rejected for product use |
| OmniTry / catvton-flux | try-on | needs FLUX.1-Fill-dev (non-commercial) / CC BY-NC | NO | rejected |
| BiRefNet (original ZhengPeng7 weights) | background removal | MIT | yes | candidate |
| RMBG-2.0 (Bria) | background removal | CC BY-NC 4.0 | NO | rejected |
| MediaPipe Pose | body landmarks | Apache-2.0 | yes | candidate for measurement estimation (future) |

Sources: github.com/fashn-AI/fashn-vton-1.5, huggingface.co/fashn-ai/fashn-vton-1.5, huggingface.co/franciszzj/Leffa,
github.com/XQ0820/open-virtual-try-on-models (third-party vendor list, used only as an index), BiRefNet HF mirrors citing ZhengPeng7/BiRefNet.
Training-data provenance of these models is not documented; legal review recommended before Stage 3.

## Benchmarks
(see section below; filled in from real runs only)
