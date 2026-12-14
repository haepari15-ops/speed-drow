# ✏️ 스피드 드로잉

같은 주제로 90초 동안 그리고, 익명으로 서로의 그림에 1~5점을 매기는 실시간 멀티플레이 게임.
Node.js + Express + Socket.IO, 프론트는 순수 HTML/CSS/JS (빌드 과정 없음).

## 게임 흐름
1. **매칭**: 닉네임 입력 후 "매칭 시작". 2명이 모이면 매칭 성사.
2. **대기**: 성사 후 30초 더 기다려요. 그 사이 최대 8명까지 합류. 인원이 2명 미만이 되면 대기로 되돌아가요.
3. **그리기**: `topics.js`의 150개 주제 중 무작위 1개, 1:30 동안 그림. 전원이 제출하면 일찍 끝나고, 시간이 끝나면 현재 그림이 자동 제출돼요.
4. **투표**: 모두가 같은 그림을 같은 순서로 한 장씩 봐요(장당 15초). 작성자는 비공개, 1~5점 투표, 내 그림엔 투표 불가.
5. **결과**: 평균 점수 순 리더보드 + 그때서야 작성자 공개. "다시 하기"로 새 매칭.

## 로컬 실행
```bash
npm install
npm run dev     # 시간 단축 모드 (대기 8초 / 그리기 20초 / 투표 8초)
npm start       # 실제 설정 (대기 30초 / 그리기 90초 / 투표 15초)
```
http://localhost:3000 을 브라우저 탭 2개 이상으로 열어서 테스트하세요.

## GitHub에 올리기
```bash
git init
git add .
git commit -m "speed drawing game"
git branch -M main
git remote add origin https://github.com/<내계정>/<저장소이름>.git
git push -u origin main
```

## Render에 배포하기
**방법 A: Blueprint (render.yaml 사용)**
1. Render 대시보드 → **New → Blueprint** → GitHub 저장소 선택
2. `render.yaml`이 자동 인식돼요 → **Apply**

**방법 B: 수동**
1. **New → Web Service** → 저장소 선택
2. Runtime `Node`, Build Command `npm install`, Start Command `npm start`
3. Health Check Path `/healthz`, Instance Type `Free`

배포가 끝나면 `https://<서비스이름>.onrender.com` 으로 접속할 수 있어요. 포트는 Render가 `PORT` 환경변수로 주니 따로 설정할 필요 없어요.

## 환경변수 (선택)
| 이름 | 기본값 | 설명 |
|---|---|---|
| `COUNTDOWN_SEC` | 30 | 매칭 성사 후 추가 대기 시간 |
| `DRAW_SEC` | 90 | 그리는 시간 |
| `VOTE_SEC` | 15 | 그림 한 장당 투표 시간 |
| `MIN_PLAYERS` | 2 | 게임 시작 최소 인원 |
| `MAX_PLAYERS` | 8 | 방 최대 인원 |

## 알아두면 좋은 점
- **무료 플랜은 15분간 접속이 없으면 잠들어요.** 첫 접속은 30~60초 걸릴 수 있어요.
- 방 상태는 서버 메모리에 있어요. **인스턴스는 1개로 운영**하세요 (여러 대로 늘리면 방이 갈라져요).
- 새로고침하거나 연결이 끊기면 그 방에서 나간 것으로 처리돼요.
- 주제를 바꾸고 싶으면 `topics.js`만 수정하면 돼요.

## 구조
```
server.js        방 상태머신 · 매칭 · 투표 · 집계
topics.js        주제 150개
public/          index.html · style.css · app.js
render.yaml      Render 배포 설정
```
