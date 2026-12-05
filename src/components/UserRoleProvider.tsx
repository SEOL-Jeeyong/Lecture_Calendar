"use client";
import React, { createContext, useContext, useEffect, useState } from "react";

export type UserRole = "lecturer" | "socialWorker";
const RoleContext = createContext({
  role: "lecturer" as UserRole,
  setRole: (_role: UserRole) => {},
  isSocialWorker: false,
  roleText: (text: string) => text,
});

export function UserRoleProvider({ children }: { children: React.ReactNode }) {
  const [role, updateRole] = useState<UserRole>("lecturer");
  useEffect(() => {
    if (localStorage.getItem("user_role") === "socialWorker") updateRole("socialWorker");
  }, []);
  const setRole = (value: UserRole) => {
    localStorage.setItem("user_role", value);
    updateRole(value);
  };
  const isSocialWorker = role === "socialWorker";
  const roleText = (text: string) => isSocialWorker
    ? text.replaceAll("새 강의 등록", "새 일정 등록")
      .replaceAll("강의 일정만 보기", "방문 일정만 보기")
      .replaceAll("강의만 보기", "방문만 보기")
      .replaceAll("강의료", "방문 비용").replaceAll("강사료", "방문 비용")
      .replaceAll("강의", "수급자 방문")
    : text;
  return <RoleContext.Provider value={{ role, setRole, isSocialWorker, roleText }}>{children}</RoleContext.Provider>;
}
export const useUserRole = () => useContext(RoleContext);
