import Link from "next/link";

export default function NotFound() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#EEF1EC] p-6">
      <div className="max-w-md w-full bg-white border border-[#D4DCD6] rounded-lg p-6 space-y-4">
        <h1 className="text-[24px] font-bold text-[#26343B]">
          Page not found
        </h1>
        <p className="text-[15px] text-[#4B5C65]">
          That route does not exist in the night control room console.
        </p>
        <Link
          href="/queue"
          className="inline-flex items-center justify-center rounded-md bg-[#1E6F86] px-4 py-2 text-[14px] font-bold text-white hover:bg-[#17586B]"
        >
          Return to priority queue
        </Link>
      </div>
    </div>
  );
}
