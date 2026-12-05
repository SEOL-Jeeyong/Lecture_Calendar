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

export function UserRoleProvider({ children }: { children: React.ReactNode }) {
  const [role, updateRole] = useState<UserRole>("lecturer");
  useEffect(() => {
    if (localStorage.getItem("user_role") === "socialWorker") updateRole("socialWorker");
    const syncRole = (event: StorageEvent) => {
      if (event.key === "user_role") updateRole(event.newValue === "socialWorker" ? "socialWorker" : "lecturer");
    };
    window.addEventListener("storage", syncRole);
    return () => window.removeEventListener("storage", syncRole);
  }, []);
  const setRole = (value: UserRole) => {
    localStorage.setItem("user_role", value);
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
    document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]').forEach((link) => {
      if (link.getAttribute("href") !== branding.manifest) link.href = branding.manifest;
    });
  }, [role]);
  return <RoleContext.Provider value={{ role, setRole, isSocialWorker, roleText }}>{children}</RoleContext.Provider>;
}
export const useUserRole = () => useContext(RoleContext);
