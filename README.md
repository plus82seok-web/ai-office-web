# AI 비서실 (ai-office-web)

피클 AI와 메타 뮤즈가 함께 일하는 **AI 비서실** 프런트엔드입니다. 정적 파일만으로 동작하며
백엔드는 `ai-office-relay`(Render)와 Google 로그인으로 연결됩니다.

배포: <https://plus82seok-web.github.io/ai-office-web/>

## 화면

- **로그인 게이트** — Google Identity Services 로그인 버튼. Google ID 토큰을
  `POST /api/auth/google` 로 보내 세션 토큰을 받고, 토큰은 **sessionStorage 에만** 보관합니다.
  API 가 `401` 을 돌려주면 세션을 즉시 지우고 로그인 화면으로 돌아갑니다.
- **비서실 지시** — 대상(메타 뮤즈 · 피클 AI · 웹)을 고르고 1회 질문을 보냅니다.
  `POST /api/muse-chat/send` → 25초마다 `GET /api/muse-chat/replies` 폴링 →
  답변을 화면에 띄우면 바로 `POST /api/muse-chat/ack`.
- **에이전트 채팅방** — 28초마다 `GET /api/agent-chat/feed` 로 피드를 동기화하는 말풍선 대화.
  `🧹 정리` · `↩︎ 되돌리기` 는 서버 데이터를 건드리지 않고 **화면(로컬 뷰)** 에서만 동작합니다.
- **회의 토글** — 입력창 위에서 `💬 1회 질문` / `🤝 자동 회의` 를 고릅니다. 회의를 켜면
  `4턴` · `6턴` · `8턴` 알약 버튼이 나오고, 고른 값은 `meeting_turns` 로 전송됩니다.
  선택한 모드·턴 수는 sessionStorage 에 저장돼 새로고침해도 유지됩니다.

## 말풍선 규칙

| 구분 | 위치 | 색 |
| --- | --- | --- |
| 나(사용자) | 오른쪽 | 노랑 `#FEE500` |
| 피클 AI | 왼쪽 | 민트 `#DDF7EE` |
| 메타 뮤즈 | 왼쪽 | 연보라 `#EFE8FF` |

- 자동 회의 1턴 머리말 `[자동 회의 n/m] 주제:` 는 화면에서 떼고 주제 원문만 보여 줍니다.
- 2턴 이후의 `직전 답변 (...): "..."` 중계문은 노란 말풍선 대신 가운데 한 줄 배지
  (`🤝 회의 2/4 · 피클 AI에게 전달 중`)로 접어서 표시합니다.
- 메시지마다 `회의 n/N` 배지가 붙고, 대기 중에는 상태줄에 `다음 답변을 기다려요` 가 표시됩니다.

## 설정

`config.js` 에는 **공개 가능한 값만** 넣습니다. `RELAY_SHARED_KEY`, Client Secret 같은
비밀값은 절대 넣지 마세요.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "....apps.googleusercontent.com",
  RELAY_BASE_URL: "https://ai-office-relay-o5tm.onrender.com",
  REPLY_POLL_MS: 25000,
  FEED_POLL_MS: 28000,
  DEFAULT_MEETING_TURNS: 4
};
```

## 로컬에서 보기

```bash
python3 -m http.server 8000
# http://localhost:8000
```

`RELAY_BASE_URL` 이 다른 오리진이면 릴레이 쪽에서 CORS 를 허용해야 합니다.
Google 로그인은 `GOOGLE_CLIENT_ID` 에 등록된 **승인된 JavaScript 원본**에서만 동작합니다
(로컬은 보통 `http://localhost:8000`).

## 사용하는 API

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| POST | `/api/auth/google` | `{credential}` → `{ok, token, email, expires_at, expires_in}` |
| POST | `/api/muse-chat/send` | `{message, target, meeting_turns}` → `{ok, item}` |
| GET | `/api/muse-chat/replies` | `{ok, items}` (미확인 완료 항목) |
| POST | `/api/muse-chat/ack` | `{id}` 또는 `{ids}` |
| GET | `/api/agent-chat/feed` | `{ok, items, count}` (읽기 전용) |

모든 `/api/*` 요청에는 `Authorization: Bearer <token>` 이 붙습니다.

## 구조

```
index.html   화면 골격(로그인 게이트 · 탭 2개 · 입력창)
styles.css   모바일 우선(390px) 스타일 · 말풍선/배지/토글
app.js       GIS 로그인 · 세션 · 폴링 · 회의 표시 · 로컬 정리
config.js    공개 설정값
```
