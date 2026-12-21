# 🔥 Era Online

[![test](https://github.com/cncnature/era/actions/workflows/test.yml/badge.svg)](https://github.com/cncnature/era/actions/workflows/test.yml)

시대가 함께 진화하는 소규모 웹 MMORPG. Node.js + TypeScript, 권위 서버, 동시접속 5명(기본) 가족용.
비상업 개인 프로젝트. 참고한 저장소와 차별점은 [docs/REFERENCES.md](docs/REFERENCES.md).

## 실행 (Node.js 22.5 이상)
```bash
npm install
npm start            # 클라이언트 빌드 + 서버 시작 (기본 포트 8080)
```
콘솔에 나오는 주소로 접속합니다.
- 내 PC: `http://localhost:8080`
- 같은 공유기의 다른 기기(아드님 PC·폰): 콘솔에 표시된 `http://192.168.x.x:8080`
- 밖에서 접속: Tailscale 같은 가상 사설망을 권장합니다. 포트를 인터넷에 직접 여는 것은 비권장입니다.
- 계정은 접속 화면의 **새 캐릭터 만들기**로 만듭니다. 가족 계정을 다 만든 뒤에는 `ALLOW_CREATE=0 npm start` 로 가입을 막을 수 있습니다.

환경변수: `PORT`, `HOST`, `MAX_PLAYERS`(기본 5), `DB`(저장 파일 경로, 기본 `data/era.db`), `ALLOW_CREATE`, `LOGIN_PER_MIN`, `STATS=1`(틱 시간 출력).

## 조작
**모바일/터치**: 왼쪽 가상 조이스틱으로 이동, 오른쪽 버튼으로 기술·공격(⚔️)·상호작용(🖐️)·가방·제작·퀘스트·채팅(💬). 터치 기기에서는 자동으로 켜집니다.

**PC**: WASD/방향키 이동 · 클릭으로 대상 선택 · Space 가까운 몬스터 공격 · E 상호작용(줍기·채집·대화) · 1~3 기술 · I 가방 · C 제작 · Q 퀘스트 · Enter 채팅(`/g` 전체, `/w 이름` 귓속말)

## 게임 흐름
채집 → 제작 → 사냥 → 퀘스트 → 석상에 재료 헌납 → **세계 시대 진화** → 새 제작법·몬스터·지역(청동기부터 고원) 개방.
시대가 오르면 접속한 모두에게 알림이 가고, 진행 상황은 서버에 저장됩니다.

## 구조
```
src/shared   프로토콜·상수·맵 생성·충돌 (서버와 클라이언트가 같은 코드)
src/server   틱 루프·관심영역·전투·AI·퀘스트·시대·저장(SQLite)·네트워크
src/client   canvas 클라이언트(예측·보간·UI)
src/bot      같은 프로토콜을 쓰는 봇 SDK와 부하 시험
content      아이템·몬스터·퀘스트·제작법·시대 JSON (시작 시 검증)
assets       Reldens(MIT) 에셋, AI 에셋 슬롯
```
## 시험
`npm test` (콘텐츠 무결성·맵 연결성·로그인·속도 제한·5명 제한·시대 진화·전투), `npm run typecheck`,
부하: `MAX_PLAYERS=60 LOGIN_PER_MIN=500 npm start` 후 `npm run bots -- 40 60`.
측정 결과(40봇, 이 샌드박스): 틱 최대 15ms(예산 50ms), 메모리 약 68MB.

## 알려진 한계
- PvP·파티·길드·거래 없음 (소규모 협동 전제).
- 클라이언트 예측 보정은 단순 방식(왕복지연 보정 후 부드럽게 접근)이라 지연이 큰 환경에서는 약간 끌릴 수 있음.
- `node:sqlite` 는 Node 22에서 실험 기능 경고가 뜹니다. 동작에는 문제 없음.
- 캐릭터 스프라이트는 하나뿐이라 플레이어 구분은 이름표로 합니다.
- 토끼·멧돼지·늑대·박쥐·곰·매머드·검치호는 Reldens에 맞는 시트가 없어 이모지로 표시합니다. 몬스터 19종 중 12종은 스프라이트입니다. `assets/ai/images/monster-<id>.png`를 넣으면 자동으로 대체됩니다.
