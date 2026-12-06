"use client";
import React, { createContext, useContext, useEffect, useState } from "react";

import { localizeRoleText, roleBranding, UserRole } from "@/lib/roleBranding";
export type { UserRole } from "@/lib/roleBranding";
const RoleContext = createContext({
  role: "lecturer" as UserRole,
  setRole: (_role: UserRole) => {},
  isSocialWorker: false,
  roleText: (text: string) => text,
});

function persistRoleCookie(value: UserRole) {
  if (typeof document === "undefined") return;
  document.cookie = `user_role=${value}; path=/; max-age=31536000; SameSite=Lax`;
}

export function UserRoleProvider({ children }: { children: React.ReactNode }) {
  const [role, updateRole] = useState<UserRole>("lecturer");
  useEffect(() => {
    const savedRole: UserRole =
      localStorage.getItem("user_role") === "socialWorker" ? "socialWorker" : "lecturer";
    persistRoleCookie(savedRole);
    if (savedRole === "socialWorker") updateRole("socialWorker");
    const syncRole = (event: StorageEvent) => {
      if (event.key === "user_role") {
        const nextRole: UserRole = event.newValue === "socialWorker" ? "socialWorker" : "lecturer";
        persistRoleCookie(nextRole);
        updateRole(nextRole);
      }
    };
    window.addEventListener("storage", syncRole);
    return () => window.removeEventListener("storage", syncRole);
  }, []);
  const setRole = (value: UserRole) => {
    localStorage.setItem("user_role", value);
    persistRoleCookie(value);
    updateRole(value);
  };
  const isSocialWorker = role === "socialWorker";
  const roleText = (text: string) => localizeRoleText(text, role);
  useEffect(() => {
    const branding = roleBranding(role);
    document.title = branding.title;
    for (const name of ["application-name", "apple-mobile-web-app-title", "description"]) {
      document.querySelectorAll<HTMLMetaElement>('meta[name="' + name + '"]').forEach((meta) => {
        meta.content = name === "description" ? branding.title : branding.name;
      });
    }
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
      meta.content = branding.themeColor;
    });
    document
      .querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]')
      .forEach((link) => {
        if (link.getAttribute("href") !== branding.icon) link.href = branding.icon;
      });
    // 동일 manifest URL(/api/manifest)을 유지한 채 노드 교체로 브라우저 재조회 유도 (WebAPK 업데이트 호환)
    document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]').forEach((link) => {
      const freshLink = document.createElement("link");
      freshLink.rel = "manifest";
      freshLink.href = branding.manifest;
      freshLink.setAttribute("data-role", role);
      link.replaceWith(freshLink);
    });
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistration("/").then((reg) => reg?.update()).catch(() => {});
    }
  }, [role]);
  return <RoleContext.Provider value={{ role, setRole, isSocialWorker, roleText }}>{children}</RoleContext.Provider>;
}
export const useUserRole = () => useContext(RoleContext);
