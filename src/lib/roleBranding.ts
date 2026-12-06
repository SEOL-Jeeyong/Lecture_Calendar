export type UserRole = "lecturer" | "socialWorker";
export function localizeRoleText(text: string, role: UserRole): string {
  if (role !== "socialWorker") return text;
  return text.replace(/강의\s*캘린더/g, "복지캘린더").replaceAll("강의", "복지").replaceAll("강사료", "복지 비용");
}
export function roleBranding(role: UserRole) {
  const welfare = role === "socialWorker";
  return {
    name: welfare ? "복지 캘린더" : "강의 캘린더",
    title: welfare ? "복지 캘린더 - 복지일정" : "강의 캘린더 - 강의일정/수납체크",
    manifest: "/api/manifest",
    icon: welfare ? "/icons/welfare-icon-192.png?v=6" : "/icons/icon-192.png?v=6",
    themeColor: welfare ? "#15803d" : "#2563eb",
  };
}
