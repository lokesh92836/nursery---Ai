"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Check } from "lucide-react";
import { compressImageFile } from "@/lib/image-compression";
import { useLowBandwidth } from "@/features/settings/low-bandwidth";

export function CameraCapture({ onCapture, disabled = false, buttonLabel = "Open rear camera" }) {
  const { lowBandwidth } = useLowBandwidth();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [capturing, setCapturing] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  function stopStream() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setOpen(false);
  }

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function startCamera() {
    setError("");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Live camera access is unavailable in this browser. Use the file picker instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1600 }, height: { ideal: 1200 } },
        audio: false,
      });
      streamRef.current = stream;
      setOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setError("Rear camera permission denied or unavailable. Choose or take a photo below.");
    }
  }

  async function takePhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    setCapturing(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error("Capture failed");
      const rawFile = new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" });
      const result = await compressImageFile(rawFile, { lowBandwidth });
      stopStream();
      onCapture(result);
    } catch (err) {
      setError(err?.message || "Could not capture image.");
    } finally {
      setCapturing(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => (open ? stopStream() : void startCamera())}
          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition disabled:opacity-50 ${
            open ? "border-red-200 bg-red-50 text-red-800" : "border-[#0A5030] bg-[#eaf5ed] text-[#0A5030] hover:bg-[#dceee3]"
          }`}
        >
          {open ? <CameraOff size={16} /> : <Camera size={16} />}
          {open ? "Close camera" : buttonLabel}
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
          {error}
        </p>
      )}

      {open && (
        <div className="space-y-2 rounded-xl border border-[#dce8dd] bg-[#063820] p-3">
          <video ref={videoRef} className="max-h-72 w-full rounded-lg object-cover" muted playsInline />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={capturing}
              onClick={() => void takePhoto()}
              className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-[#063820] hover:bg-[#eaf5ed] disabled:opacity-50"
            >
              <Check size={16} />
              {capturing ? "Compressing..." : "Capture photo"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
