"use client";

import React, { useState } from "react";
import Skeleton from "@mui/material/Skeleton";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import type { BilingualExplanation } from "@/lib/types";

/** English and Bangla alert text. Always says whether it is template or AI wording. */
export function ExplanationBody({ explanation, isLoading }: { explanation?: BilingualExplanation; isLoading?: boolean }) {
  const [lang, setLang] = useState<"en" | "bn">("en");
  if (isLoading && !explanation) return <Skeleton variant="rounded" height={64} sx={{ m: 2 }} />;
  if (!explanation) return <p className="px-4 py-3 text-[14px] text-secondary">No summary for this area. Rely on the evidence list.</p>;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-2">
        <Tabs value={lang} onChange={(_, v) => setLang(v)} aria-label="Alert language">
          <Tab value="en" label="English" />
          <Tab value="bn" label={<span lang="bn">বাংলা</span>} />
        </Tabs>
        <span className="badge badge-sm badge-ghost">
          {explanation.source === "ai" ? "AI wording, based on evidence fields" : "Template"}
        </span>
      </div>
      <p lang={lang} className="max-w-[80ch] px-4 py-3 text-[14.5px]">
        {explanation[lang]}
      </p>
    </div>
  );
}
