import Image from "next/image";
import { LoaderCircle } from "lucide-react";
import preloaderImage from "@/assets/images/preloader.png";

export function BrandPreloader() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="Loading KrishiNest-AI"
      className="grid min-h-screen place-items-center bg-[radial-gradient(ellipse_at_center,_#ffffff_0%,_#eef6f0_55%,_#e5f0e8_100%)] p-6"
    >
      <div className="flex w-full max-w-sm flex-col items-center rounded-[28px] border border-white/80 bg-white/65 px-8 py-9 shadow-[0_24px_80px_rgba(6,56,32,0.12)] backdrop-blur-xl">
        <div className="overflow-hidden rounded-[22px] border border-[#DCEEE3] bg-[#063820] p-2 shadow-lg shadow-[#063820]/15">
          <Image
            src={preloaderImage}
            alt="KrishiNest-AI"
            priority
            className="h-48 w-48 rounded-[16px] object-cover sm:h-56 sm:w-56"
          />
        </div>
        <div className="mt-7 flex items-center gap-2.5 text-sm font-medium text-[#315843]">
          <LoaderCircle
            className="h-4 w-4 animate-spin text-[#0A5030] motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span>Preparing your nursery...</span>
        </div>
        <div
          aria-hidden="true"
          className="mt-5 h-1 w-32 overflow-hidden rounded-full bg-[#DCEEE3]"
        >
          <div className="h-full w-1/2 animate-pulse rounded-full bg-[#0A5030] motion-reduce:animate-none" />
        </div>
      </div>
    </main>
  );
}
