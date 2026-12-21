# Magnific·Suno로 채울 자리

파일을 아래 이름 그대로 넣으면 게임이 자동으로 바꿔 씁니다. 없으면 지금처럼 코드로 만든 질감·기본 음악을 씁니다.
새로고침(F5)만 하면 적용되고, 서버를 다시 켤 필요는 없습니다.

## 질감 이미지 → `assets/ai/textures/` (정사각형 1024×1024 JPG, **이음새 없이 반복되는 타일**)
Magnific에서 "seamless tileable texture" 옵션이나 문구를 꼭 넣으세요.

| 파일 | 쓰이는 곳 | 프롬프트 예시 |
|---|---|---|
| ground_grass.jpg | 들판 땅 | seamless tileable texture, lush meadow grass with small clover and wildflowers, top-down, photorealistic, even lighting, no shadows |
| ground_dirt.jpg | 흙길 | seamless tileable texture, dry packed dirt road with small pebbles and wheel ruts, top-down, photorealistic, even lighting |
| ground_pave.jpg | 마을 광장 | seamless tileable texture, medieval cobblestone plaza, irregular grey granite stones with moss in gaps, top-down, photorealistic |
| wall_stone.jpg | 건물 1층 벽·성벽 | seamless tileable texture, medieval castle stone wall, rough beige limestone blocks with mortar, front view, photorealistic |
| wall_plaster.jpg | 건물 2층 벽 | seamless tileable texture, medieval half-timbered wall, cream plaster with dark oak beams, front view |
| roof_tiles.jpg | 지붕 | seamless tileable texture, old red clay roof tiles, overlapping rows, weathered, front view |

## 음악·효과음 → `assets/ai/audio/` (MP3)
| 파일 | 길이 | Suno 프롬프트 예시 |
|---|---|---|
| bgm_town.mp3 | 2~3분, 반복 | peaceful medieval fantasy village theme, harp, lute, soft strings, warm and nostalgic, MMORPG town music, instrumental, loopable |
| bgm_plains.mp3 | 2~3분, 반복 | adventurous open field fantasy theme, orchestral strings, french horn, light percussion, hopeful, MMORPG field music, instrumental |
| bgm_ruins.mp3 | 2~3분, 반복 | dark ancient ruins ambience, low choir, cello drones, distant drums, ominous, MMORPG dungeon music, instrumental |
| swing.mp3 | 0.3초 | (효과음) sword swing whoosh |
| hit.mp3 | 0.3초 | (효과음) sword hitting armor, metallic impact |
| crit.mp3 | 0.5초 | (효과음) heavy critical strike impact with crunch |
| cast.mp3 | 1초 | (효과음) magic spell charging shimmer |
| die.mp3 | 1초 | (효과음) monster death growl |
| levelup.mp3 | 2초 | (효과음) triumphant level up fanfare chime |
| pickup.mp3 | 0.3초 | (효과음) coins pickup jingle |

Suno는 노래 위주라, 효과음은 "sound effect only, no music, no vocals"를 붙이고 앞부분만 잘라 쓰면 됩니다.
