export function PageLoading({ fullScreen = false }) {
  return <div role="status" aria-live="polite" className={`flex flex-col items-center justify-center gap-6 px-6 text-center ${fullScreen ? "min-h-screen bg-white" : "min-h-[55vh]"}`}>
    <span aria-hidden="true" className="h-16 w-16 animate-spin rounded-full border-[5px] border-[#E2E8E3] border-t-[#0A5030] motion-reduce:animate-none" />
    <div><p className="text-lg font-semibold text-[#17251D]">Loading your page</p><p className="mt-1 text-sm text-[#64748B]">Please wait a moment.</p></div>
  </div>;
}
