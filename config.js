/**
 * AI 비서실 대시보드 공개 설정.
 * 여기에는 "누구나 봐도 되는 값"만 넣습니다. 절대 비밀값(RELAY_SHARED_KEY, SESSION_SECRET)을 넣지 마세요.
 *
 * GOOGLE_CLIENT_ID : Google Cloud Console > 사용자 인증 정보 > OAuth 2.0 웹 클라이언트 ID
 *                    (승인된 JavaScript 원본에 이 Pages 주소를 등록)
 * RELAY_BASE_URL   : Render 에 배포한 릴레이 주소 (끝에 / 없이)
 *                    예) https://ai-office-relay.onrender.com
 */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "535466220071-cd737jlhufgj14740ak92rmu62gddofn.apps.googleusercontent.com",
  RELAY_BASE_URL: "https://ai-office-relay-nzdh.onrender.com"
};
