/* AI 비서실 — 공개 가능한 설정만. 비밀값(RELAY_SHARED_KEY, Client Secret 등)은 절대 넣지 마세요. */
window.AI_OFFICE_CONFIG = {
  // Google Identity Services 클라이언트 ID (공개 값)
  GOOGLE_CLIENT_ID: "795985829892-5sar76fni6a0joq13ne4n32or4d48bj5.apps.googleusercontent.com",

  // 릴레이(백엔드) 주소 — 끝에 / 를 붙이지 마세요
  RELAY_BASE_URL: "https://ai-office-relay-o5tm.onrender.com",

  // 폴링 주기
  REPLY_POLL_MS: 25000,
  FEED_POLL_MS: 28000,

  // 자동 회의 기본 턴 수
  DEFAULT_MEETING_TURNS: 4
};
