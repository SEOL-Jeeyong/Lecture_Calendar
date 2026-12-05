"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import jsQR from "jsqr";
import { Camera, ImagePlus, X } from "lucide-react";
import { parseQrSyncText, QrImportConfig } from "@/lib/qrSync";
import { useModalEscape } from "@/lib/useModalEscape";
import { useBackdropClose } from "@/lib/useBackdropClose";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onRecognized: (data: QrImportConfig) => void;
}

export function QrScanModal({ isOpen, onClose, onRecognized }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number>(0);
  const generation = useRef(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useModalEscape(isOpen, onClose, 80);
  const { backdropProps, contentProps } = useBackdropClose(onClose);

  const releaseCamera = () => {
    generation.current++;
    cancelAnimationFrame(frameRef.current);
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  useEffect(() => {
    setError("");
    setBusy(false);
    setCameraOn(false);
    return releaseCamera;
  }, [isOpen]);

  const accept = (text: string) => {
    try {
      const data = parseQrSyncText(text);
      releaseCamera();
      setCameraOn(false);
      onRecognized(data);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "설정 정보를 읽을 수 없습니다.");
      return false;
    }
  };

  const decode = (source: CanvasImageSource, width: number, height: number, limit: number) => {
    const scale = Math.min(1, limit / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("이 브라우저에서 이미지 인식을 사용할 수 없습니다.");
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: "attemptBoth" })?.data;
  };

  const startCamera = async () => {
    releaseCamera();
    const current = generation.current;
    setError("");
    setBusy(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("카메라를 사용할 수 없습니다. HTTPS로 접속하거나 QR 이미지 파일을 선택해 주세요.");
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false });
      if (current !== generation.current) { stream.getTracks().forEach(track => track.stop()); return; }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) { releaseCamera(); return; }
      video.srcObject = stream;
      await video.play();
      if (current !== generation.current) return;
      setCameraOn(true);
      setBusy(false);
      let lastScan = 0;
      const scan = (now: number) => {
        if (current !== generation.current) return;
        if (now - lastScan >= 250 && video.readyState >= 2 && video.videoWidth) {
          lastScan = now;
          try {
            const result = decode(video, video.videoWidth, video.videoHeight, 960);
            if (result && accept(result)) return;
          } catch {
            setError("카메라 화면을 읽지 못했습니다. QR 이미지 파일로 다시 시도해 주세요.");
            releaseCamera();
            setCameraOn(false);
            return;
          }
        }
        frameRef.current = requestAnimationFrame(scan);
      };
      frameRef.current = requestAnimationFrame(scan);
    } catch (err) {
      if (current !== generation.current) return;
      releaseCamera();
      setCameraOn(false);
      const name = err instanceof Error ? err.name : "";
      setError(name === "NotAllowedError" ? "카메라 권한이 허용되지 않았습니다. 브라우저에서 권한을 허용하거나 QR 이미지 파일을 선택해 주세요."
        : name === "NotFoundError" ? "연결된 카메라가 없습니다. QR 이미지 파일을 선택해 주세요."
        : err instanceof Error ? err.message : "카메라를 시작하지 못했습니다.");
      setBusy(false);
    }
  };

  const scanFile = async (file?: File) => {
    if (!file) return;
    releaseCamera();
    const current = generation.current;
    setCameraOn(false);
    setError("");
    setBusy(true);
    let url = "";
    try {
      if (!file.type.startsWith("image/") || file.size > 15 * 1024 * 1024) throw new Error("15MB 이하의 QR 코드 이미지 파일을 선택해 주세요.");
      url = URL.createObjectURL(file);
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("이미지를 열 수 없습니다. PNG 또는 JPG 파일로 다시 시도해 주세요."));
        image.src = url;
      });
      if (current !== generation.current) return;
      const result = decode(image, image.naturalWidth, image.naturalHeight, 2048);
      if (!result) throw new Error("이미지에서 QR 코드를 찾지 못했습니다. 코드 전체가 선명하게 보이는 이미지를 선택해 주세요.");
      accept(result);
    } catch (err) {
      if (current === generation.current) setError(err instanceof Error ? err.message : "이미지를 인식하지 못했습니다.");
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (current === generation.current) setBusy(false);
    }
  };

  if (!isOpen || typeof document === "undefined") return null;
  return createPortal(
    <div {...backdropProps} className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
      <section {...contentProps} role="dialog" aria-modal="true" aria-labelledby="qr-scan-title" className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <h2 id="qr-scan-title" className="text-lg font-bold text-slate-900">QR 코드 인식</h2>
          <button type="button" onClick={onClose} aria-label="QR 인식 닫기" className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <p className="mt-2 text-sm text-slate-600">다른 기기의 기본정보 전송 QR 코드를 카메라로 비추거나 QR 이미지 파일을 선택하세요.</p>
        <div className="relative mt-4 aspect-square overflow-hidden rounded-xl bg-slate-950">
          <video ref={videoRef} autoPlay muted playsInline aria-label="QR 코드 스캔 카메라" className="h-full w-full object-contain" />
          {!cameraOn && <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-300">{busy ? "인식 준비 중…" : "카메라 시작을 눌러 주세요"}</div>}
        </div>
        {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => cameraOn ? (releaseCamera(), setCameraOn(false)) : void startCamera()} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><Camera className="h-4 w-4" />{cameraOn ? "카메라 중지" : "카메라 시작"}</button>
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50"><ImagePlus className="h-4 w-4" />QR 이미지 선택</button>
          <input ref={fileRef} type="file" accept="image/*" aria-label="QR 이미지 파일" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void scanFile(file); }} />
        </div>
        <p className="mt-3 text-xs text-slate-500">인식 후 내용을 확인하고 적용할 수 있습니다. 이미지와 카메라 화면은 서버로 전송되지 않습니다.</p>
      </section>
    </div>, document.body
  );
}
