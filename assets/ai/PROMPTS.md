# AI 에셋 슬롯 (Magnific / Suno)
이 환경에서는 Magnific·Suno 연동을 쓸 수 없어, 직접 만든 파일을 아래 경로에 넣으면 클라이언트가 자동으로 우선 사용합니다.
파일이 없으면 Reldens(MIT) 에셋 → 이모지 순으로 대체됩니다. 생성 도구·날짜·요금제를 이 파일 하단에 기록하세요.

## 이미지 (assets/ai/images/, PNG 투명 배경)
| 파일 | 크기 | Magnific 프롬프트 |
|---|---|---|
| tileset-stone.png | 512x512, 32px 격자 | seamless top-down 2D RPG tileset, stone age: grass, dirt, sand, shallow water, rock, cave floor, hand-painted, flat colors, no text |
| tileset-bronze.png | 512x512 | same grid, bronze age: packed earth, clay brick wall, stone road, torches |
| player-sheet.png | 3열×4행 (행: 아래·왼·오른·위, 열: 걷기 3프레임), 예) 96x128 | top-down 2D RPG character walk cycle, prehistoric hunter, fur clothes, 32px per frame, transparent background |
| monster-<몬스터id>.png (예: monster-hare, boar, wolf, mammoth, bat, cave_bear, saber_cat) | 3열×4행, 0행(정면)만 사용, 프레임 간격 0 | same style, one animal per sheet |
| ui-frame.png | 256x256 | stone-carved UI panel frame, 9-slice friendly |

## 음악 (assets/ai/audio/, MP3)
| 파일 | Suno 프롬프트 |
|---|---|
| bgm-hearth.mp3 | instrumental, calm tribal village ambience, frame drum, flute, warm, loopable, 90 bpm |
| bgm-wilds.mp3 | instrumental, adventurous primal exploration, bone flute, deep drums, 110 bpm |
| bgm-cavern.mp3 | instrumental, dark echoing cave, low drone, sparse percussion |
| bgm-era-up.mp3 | instrumental, 8 second triumphant fanfare, horns and drums |

## 생성 기록
(도구 / 일자 / 요금제 / 파일)
