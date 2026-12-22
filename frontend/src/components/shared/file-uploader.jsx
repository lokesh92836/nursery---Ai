"use client";
import React, { useRef, useState } from "react";
import { UploadCloud, CheckCircle2, AlertCircle, Trash2, ExternalLink } from "lucide-react";
import { apiClient, ApiError, uploadFileViaBackend } from "@/lib/api-client";
import { useAuth } from "@/features/auth/auth-context";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
export function FileUploader({ bucket, accept = "image/jpeg,image/png,image/webp", maxSizeBytes = 10 * 1024 * 1024, label = "Upload to secure Supabase Storage", helperText = "Uses FastAPI signed upload session (/api/v1/files/upload-sessions)", onUploaded, onRemoved, }) {
    const { isAuthenticated } = useAuth();
    const inputRef = useRef(null);
    const [progress, setProgress] = useState(0);
    const [status, setStatus] = useState("idle");
    const [errorMsg, setErrorMsg] = useState(null);
    const [uploadedFile, setUploadedFile] = useState(null);
    const [localPreview, setLocalPreview] = useState(null);
    const [signedDownloadUrl, setSignedDownloadUrl] = useState(null);
    const handleFileChange = async (e) => {
        const file = e.target.files?.[0];
        if (!file)
            return;
        if (file.size > maxSizeBytes) {
            setStatus("error");
            setErrorMsg(`File exceeds ${(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB limit.`);
            return;
        }
        const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
        if (preview)
            setLocalPreview(preview);
        if (!isAuthenticated) {
            setStatus("error");
            setErrorMsg("Sign in first to upload files through the authenticated FastAPI storage endpoint.");
            return;
        }
        setStatus("uploading");
        setProgress(5);
        setErrorMsg(null);
        try {
            const metadata = await uploadFileViaBackend(bucket, file, setProgress);
            setUploadedFile(metadata);
            setStatus("success");
            onUploaded?.(metadata, preview);
        }
        catch (err) {
            setStatus("error");
            setErrorMsg(err instanceof ApiError
                ? err.message
                : "Upload failed. Ensure FastAPI and Supabase Storage are configured.");
        }
    };
    const handleFetchSignedDownload = async () => {
        if (!uploadedFile)
            return;
        try {
            const res = await apiClient.getDownloadUrl(uploadedFile.file_id);
            setSignedDownloadUrl(res.signed_url);
        }
        catch (err) {
            setErrorMsg(err instanceof ApiError ? err.message : "Failed to generate signed URL.");
        }
    };
    const handleDelete = async () => {
        if (!uploadedFile)
            return;
        try {
            await apiClient.deleteFile(uploadedFile.file_id);
            setUploadedFile(null);
            setLocalPreview(null);
            setSignedDownloadUrl(null);
            setStatus("idle");
            setProgress(0);
            onRemoved?.();
        }
        catch (err) {
            setErrorMsg(err instanceof ApiError ? err.message : "Failed to delete file.");
        }
    };
    return (<div className="rounded-[12px] border border-dashed border-[#CBD5CE] bg-[#F7F9F7] p-4">
      <input ref={inputRef} type="file" accept={accept} className="hidden" onChange={(e) => void handleFileChange(e)}/>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#DCEEE3] text-[#0A5030]">
            <UploadCloud className="h-5 w-5" aria-hidden="true"/>
          </div>
          <div>
            <p className="text-sm font-medium text-[#17251D]">{label}</p>
            <p className="text-xs text-[#64748B]">{helperText}</p>
            <div className="mt-1 flex items-center gap-2">
              <Badge variant="outline">Bucket: {bucket}</Badge>
              {!isAuthenticated && (<Badge variant="warning">Sign in required for upload</Badge>)}
            </div>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={status === "uploading"}>
          {status === "uploading" ? `Uploading ${progress}%` : "Choose file"}
        </Button>
      </div>

      {status === "uploading" && (<div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#E2E8E3]">
          <div className="h-full bg-[#0A5030] transition-all duration-200" style={{ width: `${progress}%` }}/>
        </div>)}

      {status === "error" && errorMsg && (<div className="mt-3 flex items-center gap-2 rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#B42318]">
          <AlertCircle className="h-4 w-4 shrink-0"/>
          <span>{errorMsg}</span>
        </div>)}

      {status === "success" && uploadedFile && (<div className="mt-3 flex flex-col gap-2 rounded-[10px] border border-[#E2E8E3] bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            {localPreview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={localPreview} alt="Uploaded preview" className="h-10 w-10 rounded-[8px] object-cover border border-[#E2E8E3]"/>)}
            <div>
              <p className="flex items-center gap-1.5 text-xs font-medium text-[#0A5030]">
                <CheckCircle2 className="h-4 w-4"/>
                Stored in {uploadedFile.bucket}
              </p>
              <p className="text-xs text-[#64748B] truncate max-w-[260px]">
                {uploadedFile.object_path}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void handleFetchSignedDownload()}>
              <ExternalLink className="h-3.5 w-3.5"/>
              Signed URL
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => void handleDelete()} className="text-[#B42318] hover:bg-red-50 hover:text-[#B42318]">
              <Trash2 className="h-3.5 w-3.5"/>
              Delete
            </Button>
          </div>
        </div>)}

      {signedDownloadUrl && (<p className="mt-2 text-xs text-[#0A5030]">
          Short-lived signed URL issued (300s):{" "}
          <a href={signedDownloadUrl} target="_blank" rel="noreferrer" className="underline font-medium">
            Open file
          </a>
        </p>)}
    </div>);
}
