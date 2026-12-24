"use client";
import { createContext, useContext, type ComponentProps } from "react";
import Link from "next/link";

const Prefix = createContext("");
export function CompanyLinks({ companyId, children }: { companyId: number; children: React.ReactNode }) {
  return <Prefix.Provider value={`/c/${companyId}`}>{children}</Prefix.Provider>;
}
function useCompanyUrl(href?: string) {
  const prefix = useContext(Prefix);
  if (!prefix || !href?.startsWith("/") || href.startsWith("//")) return href;
  return prefix + (href === "/" ? "" : href);
}
export default function CompanyLink(props: ComponentProps<typeof Link> & { href: string }) {
  const href = useCompanyUrl(props.href)!;
  return <Link {...props} href={href} />;
}
export function CompanyAnchor(props: ComponentProps<"a">) {
  return <a {...props} href={useCompanyUrl(props.href)} />;
}
export function CompanyImage(props: ComponentProps<"img"> & { src: string }) {
  return <img {...props} alt={props.alt ?? ""} src={useCompanyUrl(props.src)} />;
}
export function CompanyFrame(props: ComponentProps<"iframe">) {
  return <iframe {...props} src={useCompanyUrl(props.src)} />;
}
export function FilterForm(props: ComponentProps<"form"> & { action: string }) {
  return <form {...props} action={useCompanyUrl(props.action)} />;
}
