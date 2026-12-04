"use client";

import React from "react";
import { Button } from "@/components/ui/primitives";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#EEF1EC] p-6">
      <div className="max-w-md w-full bg-white border border-[#D4DCD6] rounded-lg p-6 space-y-4">
        <h1 className="text-[20px] font-bold text-[#26343B]">
          Unable to load the control room view
        </h1>
        <p className="text-[15px] text-[#4B5C65]">
          {error.message || "An unexpected error occurred while rendering this page."}
        </p>
        <Button onClick={reset}>Retry loading</Button>
      </div>
    </div>
  );
}
