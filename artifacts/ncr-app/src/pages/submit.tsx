import { Layout } from "@/components/layout";
import { useState, useRef, useEffect } from "react";
import { useDraft, DraftPayload } from "@/hooks/useDraft";
import { DraftBanner } from "@/components/draft-banner";
import { DraftPreviewModal, DraftEntry } from "@/components/draft-preview-modal";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useAuth } from "@/contexts/auth";
import {
  useListProcesses,
  useRequestUploadUrl,
  useGetUploadLimits,
  useCreateReport,
  getListReportsQueryKey,
  getGetReportStatsQueryKey,
  getListProcessesQueryKey,
} from "@workspace/api-client-react";
import { compressImage } from "@/lib/image-compression";
import {
  DEFAULT_UPLOAD_LIMITS,
  checkVideo,
  formatBytes,
  isVideoFile,
  putWithProgress,
  resolveVideoType,
} from "@/lib/attachments";
import {
  Form,
  FormField,
} from "@/components/ui/form";
import { useToast } from "@/hooks/use-toast";
import {
  Camera,
  Video,
  Loader2,
  CheckCircle2,
  X,
  Plus,
  Search,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";

const FACTORY_OPTIONS = [
  { label: "아산공장", value: "아산", plantCd: "SA00" },
  { label: "화성공장", value: "화성", plantCd: "SH00" },
] as const;

const FACTORY_TO_PLANT_CD: Record<string, string> = {
  아산: "SA00",
  화성: "SH00",
};

// Vite BASE_URL 기반 — Replit 서브패스 배포에서도 올바른 /api 경로 생성.
// (옛 VITE_ERP_API_BASE env 방식은 서브패스 환경에서 /api/... → 404)
const API_BASE = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api`;

function parseHogi(raw?: string): number | null {
  if (!raw) return null;
  const m = raw.match(/\d+/);
  return m ? Number(m[0]) : null;
}

type ErpCandidate = { code: string; name: string; category: string; id: number; createdAt: string; score?: number };

type ErpLookup = {
  ok: boolean;
  itemCode?: string;
  modelName?: string;
  itemGroup?: string;
  itemGroupCd?: string;
  factory?: string;
  plantCd?: string;
  shipmentUnit?: string;
  orderCount?: number;
  matchedOrders?: { PRODT_ORDER_NO: string; ORDER_STATUS: string; PLAN_START: string | null }[];
  reason?: string;
  candidates?: ErpCandidate[];
};

const todayStr = () => new Date().toISOString().split("T")[0];

const PRODUCT_TYPES = [
  { label: "양산", value: "양산" },
  { label: "개발", value: "개발" },
] as const;

const ACTION_DIRECTIONS = [
  "업체 방문 수정",
  "생산팀 자체 수정",
  "업체 반출 및 수정 입고",
] as const;

// 2026-11-12 화성 업무개선 미팅 반영:
//  - 화성(SH00)은 제품품번 대신 기종명·부품명 수기 입력(필수), 부품코드 선택.
//    품질 담당자가 나중에 품목코드를 보완.
//  - 아산(SA00)은 기존대로 제품품번(itemCode) 필수.
// superRefine 으로 공장별 조건부 검증.
const formSchema = z.object({
  productType: z.enum(["양산", "개발"]).default("양산"),
  registrantName: z.string().min(1, "등록자명을 입력해주세요"),
  factory: z.string().min(1, "공장을 선택해주세요"),
  processName: z.string().min(1, "공정을 선택해주세요"),
  itemCode: z.string().optional(),            // 공장별 조건 — superRefine
  modelName: z.string().optional(),           // 공장별 조건 (화성 필수)
  partName: z.string().optional(),            // 화성 전용 수기 부품명 (필수)
  shipmentUnit: z.string().optional(),
  itemGroup: z.string().optional(),
  partCode: z.string().optional(),
  occurrenceDate: z.string().optional(),
  defectQty: z.preprocess(
    (v) => (v === "" || v === undefined || v === null ? undefined : Number(v)),
    z.number().int().min(0).optional(),
  ),
  description: z.string().min(1, "부적합 현상을 입력해주세요"),
}).superRefine((v, ctx) => {
  const isHwaseong = v.factory === "화성";
  if (isHwaseong) {
    if (!v.modelName?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["modelName"], message: "기종명을 입력해주세요" });
    }
    if (!v.partName?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["partName"], message: "부품명을 입력해주세요" });
    }
    // itemCode 는 선택. 비어있으면 submit 시 modelName 으로 자동 채움.
  } else {
    if (!v.itemCode?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["itemCode"], message: "제품품번을 입력해주세요" });
    }
  }
});

type FormValues = z.infer<typeof formSchema>;

function FieldRow({
  label,
  children,
  required,
  error,
  dataTour,
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  error?: string;
  dataTour?: string;
}) {
  return (
    <div className="px-5 py-4 border-b border-[#F2F4F6]" {...(dataTour ? { "data-tour": dataTour } : {})}>
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-[13px] font-semibold text-[#191F28]">{label}{required && <span className="ml-0.5 text-red-500">*</span>}</span>
      </div>
      {children}
      {error && <p className="text-[11px] text-red-500 mt-1.5">{error}</p>}
    </div>
  );
}

function GroupDivider({ title }: { title: string }) {
  return (
    <div className="bg-[#F8F9FA] border-y border-[#F2F4F6] px-5 py-3">
      <span className="font-bold text-[#8B95A1] tracking-widest uppercase text-[20px]">{title}</span>
    </div>
  );
}


type PendingAttachment = {
  file: File;
  kind: "image" | "video";
  preview: string;
  contentType: string;
};

export default function SubmitReport() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const { user } = useAuth();

  // 사진·동영상 첨부 (합산 최대 개수는 서버 설정값)
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [uploadProgress, setUploadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  const skipFactoryClearRef = useRef(false);
  const factoryEffectMountedRef = useRef(false);

  const [erpSearchProduct, setErpSearchProduct] = useState("");
  const [erpSearchGroup, setErpSearchGroup] = useState("");
  const [erpSearchHogi, setErpSearchHogi] = useState("");
  const [erpSearchResult, setErpSearchResult] = useState<ErpLookup | null>(null);
  const [erpSearchLoading, setErpSearchLoading] = useState(false);

  const requestUploadUrl = useRequestUploadUrl();
  const createReport = useCreateReport();

  const { saveDraft, loadDraft, clearDraft, hasDraft } = useDraft<FormValues>("ncr-draft-submit");
  const [draftBannerData, setDraftBannerData] = useState<{ savedAt: number } | null>(null);
  const [draftPreviewOpen, setDraftPreviewOpen] = useState(false);
  const [draftPreviewPayload, setDraftPreviewPayload] = useState<DraftPayload<FormValues> | null>(null);

  const profileDefaults = () => ({
    productType: "양산" as "양산" | "개발",
    registrantName: user?.displayName ?? "",
    factory: user?.factory ?? "",
    processName: user?.processName ?? "",
    itemCode: "",
    partCode: "",
    partName: "",
    modelName: "",
    shipmentUnit: "",
    itemGroup: "",
    occurrenceDate: todayStr(),
    defectQty: undefined as number | undefined,
    description: "",
  });

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: profileDefaults(),
  });

  const selectedProductType = form.watch("productType");
  const selectedFactory = form.watch("factory");
  const selectedPlantCd = FACTORY_TO_PLANT_CD[selectedFactory] ?? "";


  // 사용 중인 공정만 내려온다 (관리자가 사용 중지한 공정은 제외)
  const { data: processes = [], isFetched: processesFetched } = useListProcesses(
    selectedPlantCd ? { plantCd: selectedPlantCd } : undefined,
    { query: { enabled: !!selectedPlantCd, queryKey: getListProcessesQueryKey(selectedPlantCd ? { plantCd: selectedPlantCd } : undefined) } },
  );
  const selectedProcessName = form.watch("processName");

  // 프로필 기본값·복원한 초안의 공정이 사용 중지되었거나 이 공장 목록에 없으면 비워 다시 고르게 한다.
  // 공정 목록을 다 불러온 뒤(0개여도) 판단하고, 초안 복원으로 값이 바뀔 때도 다시 검사한다.
  useEffect(() => {
    if (!selectedPlantCd || !processesFetched) return;
    if (selectedProcessName && !processes.some((p) => p.processNm === selectedProcessName)) {
      form.setValue("processName", "", { shouldValidate: form.formState.isSubmitted });
    }
  }, [processes, processesFetched, selectedPlantCd, selectedProcessName]);

  useEffect(() => {
    if (user) {
      skipFactoryClearRef.current = true;
      form.reset(profileDefaults());
      setTimeout(() => { skipFactoryClearRef.current = false; }, 0);
    }
  }, [user?.id]);

  useEffect(() => {
    if (!factoryEffectMountedRef.current) {
      factoryEffectMountedRef.current = true;
      return;
    }
    if (skipFactoryClearRef.current) return;
    if (selectedFactory) {
      form.setValue("processName", "");
    }
  }, [selectedFactory]);

  // 드래프트 배너 노출
  useEffect(() => {
    if (hasDraft) {
      const draft = loadDraft();
      if (draft) setDraftBannerData({ savedAt: draft.savedAt });
    }
  }, [hasDraft]);

  // 폼 변경 시 자동저장
  useEffect(() => {
    const sub = form.watch((values) => {
      saveDraft(values as FormValues);
    });
    return () => sub.unsubscribe();
  }, [form, saveDraft]);


  // 부품코드/제품/품목그룹/거래처/호기 — 아무거나 입력 → 단건이면 자동 입력, 다건이면 후보 표시 (유사도 순)
  const searchErpByProduct = async () => {
    const product = erpSearchProduct.trim();
    const itemGroup = erpSearchGroup.trim();
    const hogi = parseHogi(erpSearchHogi);
    if (!product && !itemGroup && hogi == null) return;
    setErpSearchLoading(true);
    setErpSearchResult(null);
    try {
      const params = new URLSearchParams();
      if (product) params.set("product", product);
      if (itemGroup) params.set("itemGroup", itemGroup);
      if (hogi != null) params.set("hogi", String(hogi));
      const token = localStorage.getItem("ncr_auth_token");
      const res = await fetch(`${API_BASE}/erp/input-data?${params}`, {
        credentials: "include",
        cache: "no-store",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: ErpLookup = await res.json();
      setErpSearchResult(data);
    } catch {
      setErpSearchResult({ ok: false, reason: "네트워크 오류가 발생했습니다." });
    } finally {
      setErpSearchLoading(false);
    }
  };

  // 검색어를 모두 지우면 이전 검색 결과도 닫는다
  useEffect(() => {
    if (!erpSearchProduct.trim() && !erpSearchGroup.trim() && !erpSearchHogi.trim()) setErpSearchResult(null);
  }, [erpSearchProduct, erpSearchGroup, erpSearchHogi]);

  // ERP 결과(또는 후보)로 폼 필드 자동 입력
  const fillFromErp = (result: ErpLookup | ErpCandidate) => {
    const isCandidate = "code" in result;
    const itemCode = isCandidate ? result.code : result.itemCode;
    const modelName = isCandidate ? result.name : result.modelName;
    const factory = isCandidate ? undefined : result.factory;
    const shipmentUnit = isCandidate ? undefined : result.shipmentUnit;
    const itemGroup = isCandidate ? result.category : result.itemGroup;
    if (itemCode) form.setValue("itemCode", itemCode, { shouldValidate: true });
    if (modelName) form.setValue("modelName", modelName, { shouldValidate: true });
    if (factory) {
      skipFactoryClearRef.current = true;
      form.setValue("factory", factory, { shouldValidate: true });
      setTimeout(() => { skipFactoryClearRef.current = false; }, 0);
    }
    if (shipmentUnit) form.setValue("shipmentUnit", shipmentUnit, { shouldValidate: true });
    if (itemGroup) form.setValue("itemGroup", itemGroup, { shouldValidate: true });
    setErpSearchResult(null);
    setErpSearchProduct("");
    setErpSearchHogi("");
  };

  const { data: uploadLimitsData } = useGetUploadLimits();
  const uploadLimits = uploadLimitsData ?? DEFAULT_UPLOAD_LIMITS;
  const MAX_ATTACHMENTS = uploadLimits.maxAttachments;
  const photoCount = attachments.filter((a) => a.kind === "image").length;
  const videoCount = attachments.length - photoCount;

  const handleAttachmentSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;

    // 동영상은 형식·용량을 먼저 검사해 한도를 넘는 파일은 안내 후 제외
    const rejected: string[] = [];
    const accepted = files.filter((f) => {
      if (!isVideoFile(f) && !f.type.startsWith("image/") && !/\.(mov|mp4|webm)$/i.test(f.name)) {
        rejected.push(`${f.name}: 사진 또는 동영상 파일만 첨부할 수 있습니다.`);
        return false;
      }
      if (isVideoFile(f) || /\.(mov|mp4|webm)$/i.test(f.name)) {
        const problem = checkVideo(f, uploadLimits);
        if (problem) {
          rejected.push(problem);
          return false;
        }
      }
      return true;
    });
    if (rejected.length > 0) {
      toast({ title: "첨부할 수 없는 파일", description: rejected.join("\n"), variant: "destructive" });
    }

    const remaining = MAX_ATTACHMENTS - attachments.length;
    const toAdd = accepted.slice(0, Math.max(0, remaining));
    if (accepted.length > remaining) {
      toast({
        title: `사진·동영상은 합쳐서 최대 ${MAX_ATTACHMENTS}개까지 첨부할 수 있습니다`,
        description: `${Math.max(0, remaining)}개만 추가됩니다.`,
      });
    }
    if (toAdd.length === 0) return;

    try {
      const prepared = await Promise.all(
        toAdd.map(async (f): Promise<PendingAttachment> => {
          if (isVideoFile(f) || /\.(mov|mp4|webm)$/i.test(f.name)) {
            // 동영상은 압축하지 않고 원본 그대로 올린다
            return { file: f, kind: "video", preview: URL.createObjectURL(f), contentType: resolveVideoType(f) };
          }
          const compressed = await compressImage(f, 500);
          return { file: compressed, kind: "image", preview: URL.createObjectURL(compressed), contentType: compressed.type || "image/jpeg" };
        }),
      );
      setAttachments((prev) => [...prev, ...prepared]);
    } catch {
      toast({ title: "오류", description: "파일 처리 중 문제가 발생했습니다.", variant: "destructive" });
    }
  };

  const removeAttachment = (idx: number) => {
    setAttachments((prev) => {
      const target = prev[idx];
      if (target) URL.revokeObjectURL(target.preview);
      return prev.filter((_, i) => i !== idx);
    });
  };

  // 모든 첨부를 순서대로 올리면서 전체 진행률을 갱신한다.
  const uploadAttachments = async (): Promise<{ imageUrls: string[]; videoUrls: string[] }> => {
    const total = attachments.reduce((sum, a) => sum + a.file.size, 0);
    const loadedPerFile = attachments.map(() => 0);
    setUploadProgress({ loaded: 0, total });
    const imageUrls: string[] = [];
    const videoUrls: string[] = [];
    // 동시에 너무 많이 올리면 현장 와이파이가 버티지 못해 2개씩 나눠 올린다
    const results: string[] = new Array(attachments.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < attachments.length) {
        const idx = cursor++;
        const a = attachments[idx]!;
        const { uploadURL, objectPath } = await requestUploadUrl.mutateAsync({
          data: {
            name: a.file.name || (a.kind === "video" ? "video.mp4" : "photo.jpg"),
            size: a.file.size,
            contentType: a.contentType,
          },
        });
        await putWithProgress(uploadURL, a.file, a.contentType, (loaded) => {
          loadedPerFile[idx] = loaded;
          setUploadProgress({ loaded: loadedPerFile.reduce((x, y) => x + y, 0), total });
        });
        results[idx] = `/api/storage${objectPath}`;
      }
    };
    await Promise.all([worker(), worker()]);
    attachments.forEach((a, i) => {
      if (a.kind === "video") videoUrls.push(results[i]!);
      else imageUrls.push(results[i]!);
    });
    return { imageUrls, videoUrls };
  };

  const deriveIssuingTeam = (processName: string): string => {
    if (processName.includes("1라인")) return "1라인";
    if (processName.includes("2라인")) return "2라인";
    return processName;
  };

  const onSubmit = async (values: FormValues) => {
    // 목록에 없는 공정(사용 중지 등)으로는 제출하지 않는다. 서버도 한 번 더 막는다.
    const selectedProcess = processes.find((p) => p.processNm === values.processName);
    if (!selectedProcess) {
      form.setValue("processName", "");
      form.setError("processName", { message: "공정을 목록에서 다시 선택해주세요" });
      return;
    }
    setIsUploading(true);
    // 화성 공장: 부품명이 수기 입력된 경우 description 앞에 prepend 해서
    // QC·분석에서도 어느 부품인지 즉시 보이게 (미팅 결론 반영).
    const isHwaseong = values.factory === "화성";
    const partName = (values.partName ?? "").trim();
    const description = isHwaseong && partName
      ? `[부품: ${partName}] ${values.description}`
      : values.description;
    const effectiveValues = { ...values, description };
    try {
      const { imageUrls, videoUrls } = await uploadAttachments();

      await createReport.mutateAsync({
        data: {
          modelName: values.modelName || null,
          processName: values.processName,
          defectType: "",
          // 화성이면 부품명이 description 앞에 prepend 되어 QC·분석에서 바로 보임.
          description,
          reportDate: new Date().toISOString(),
          imageUrl: imageUrls[0] ?? null,
          imageUrls: imageUrls.length > 0 ? imageUrls : null,
          videoUrls: videoUrls.length > 0 ? videoUrls : null,
          registrantName: values.registrantName || null,
          ncrType: "공정",
          ncrGbnCd: "QC",
          factory: values.factory || null,
          plantCd: selectedPlantCd || user?.plantCd || null,
          processCd: selectedProcess.processCd,
          shipmentUnit: values.shipmentUnit || null,
          defectQty: values.defectQty != null ? Math.round(values.defectQty) : null,
          occurrenceDate: values.occurrenceDate
            ? new Date(values.occurrenceDate).toISOString()
            : null,
          issuingTeam: deriveIssuingTeam(values.processName),
          // 귀책부서는 등록자 팀이 아니라 QC 가 분석하면서 지정한다.
          deptCd: null,
          flawTypeCd: null,
          productType: values.productType,
          // 화성(SH00) 생산은 품목코드를 보통 모르므로 기종명을 임시로 itemCode 자리에 넣고
          // QC 가 추후 보완. 아산은 ERP 검색으로 이미 itemCode 가 채워진 상태.
          itemCode: (values.itemCode?.trim() || values.modelName?.trim() || "미정"),
          itemGroup: values.itemGroup || null,
          partCode: values.partCode || null,
          shipmentDateFrom: null,
          shipmentDateTo: null,
          remarks: null,
        },
      });

      queryClient.invalidateQueries({ queryKey: getListReportsQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetReportStatsQueryKey() });

      clearDraft();
      setDraftBannerData(null);
      setIsSuccess(true);
      form.reset(profileDefaults());
      attachments.forEach((a) => URL.revokeObjectURL(a.preview));
      setAttachments([]);
    } catch (e: unknown) {
      const serverMsg = (e as { data?: { error?: string } | null })?.data?.error;
      const plainMsg = e instanceof Error && e.message.includes("업로드") ? e.message : null;
      toast({
        title: "제출 실패",
        description: serverMsg ?? plainMsg ?? "보고서 전송에 실패했습니다. 다시 시도해주세요.",
        variant: "destructive",
      });
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
    }
  };

  if (isSuccess) {
    return (
      <Layout>
        <div className="flex flex-col items-center justify-center min-h-[80vh] p-6 text-center">
          <div className="bg-white rounded-3xl border border-border shadow-sm p-10 w-full max-w-sm">
            <div className="w-16 h-16 bg-emerald-100 rounded-2xl flex items-center justify-center mx-auto mb-5">
              <CheckCircle2 className="h-8 w-8 text-emerald-500" strokeWidth={1.8} />
            </div>
            <h2 className="text-xl font-bold text-foreground mb-2">
              보고서가 접수되었습니다
            </h2>
            <p className="text-sm text-muted-foreground leading-relaxed mb-6">
              공정 부적합이 성공적으로 등록되었습니다.
              <br />
              관리자 검토 후 ERP에 동기화됩니다.
            </p>
            <button
              className="w-full rounded-xl font-semibold bg-[#1A1A1A] text-white py-3 text-[15px] flex items-center justify-center gap-2 transition-all hover:bg-[#333]"
              onClick={() => setIsSuccess(false)}
            >
              <Plus className="h-4 w-4" />
              새 보고서 작성
            </button>
          </div>
        </div>
      </Layout>
    );
  }

  const SEL = "bg-[#1A1A1A] text-white";
  const UNSEL = "bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]";
  const CHIP_SEL = "border-[#1A1A1A] bg-[#F2F4F6] text-[#1A1A1A] font-semibold";
  const CHIP_UNSEL = "border-[#E5E8EB] text-[#4E5968] hover:border-[#1A1A1A]/30";

  return (
    <Layout>
      <div className="bg-white min-h-screen max-w-lg md:max-w-2xl mx-auto" style={{ fontFamily: "'Pretendard', 'Apple SD Gothic Neo', sans-serif" }}>

        {/* 페이지 헤더 */}
        <div data-tour="submit-header" className="px-5 pt-5 pb-3 border-b border-[#F2F4F6]">
          <h1 className="text-[20px] font-bold text-[#191F28]">공정 부적합 등록 및 관리</h1>
          <p className="text-[13px] text-[#8B95A1] mt-0.5">현장 부적합 사항을 모바일로 등록합니다</p>
        </div>

        {draftBannerData && (
          <div className="px-5 pt-4">
            <DraftBanner
              savedAt={draftBannerData.savedAt}
              onRestore={() => {
                const draft = loadDraft();
                if (draft) {
                  setDraftPreviewPayload(draft);
                  setDraftPreviewOpen(true);
                }
              }}
              onDiscard={() => {
                clearDraft();
                setDraftBannerData(null);
                form.reset(profileDefaults());
              }}
            />
          </div>
        )}
        <DraftPreviewModal
          open={draftPreviewOpen}
          savedAt={draftPreviewPayload?.savedAt ?? 0}
          entries={(() => {
            if (!draftPreviewPayload) return [];
            const v = draftPreviewPayload.values;
            const result: DraftEntry[] = [];
            const add = (label: string, val: unknown) => {
              if (val != null && val !== "" && val !== 0) result.push({ label, value: String(val) });
            };
            add("제품 구분", v.productType);
            add("등록자", v.registrantName);
            add("공장", v.factory);
            add("공정", v.processName);
            add("부품코드", v.itemCode);
            add("제품명", v.modelName);
            add("발생일", v.occurrenceDate);
            add("부적합 수량", v.defectQty);
            add("부적합 현상", v.description);
            return result;
          })()}
          onApply={() => {
            if (draftPreviewPayload) form.reset(draftPreviewPayload.values);
            clearDraft();
            setDraftBannerData(null);
            setDraftPreviewOpen(false);
            setDraftPreviewPayload(null);
          }}
          onDiscard={() => {
            clearDraft();
            setDraftBannerData(null);
            setDraftPreviewOpen(false);
            setDraftPreviewPayload(null);
            form.reset(profileDefaults());
          }}
          onClose={() => setDraftPreviewOpen(false)}
        />

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)}>

            {/* ── 제품 구분 ── */}
            <FormField
              control={form.control}
              name="productType"
              render={({ field }) => (
                <FieldRow label="제품 구분" dataTour="submit-product-type">
                  <div className="grid grid-cols-2 gap-2">
                    {PRODUCT_TYPES.map((pt) => (
                      <button
                        key={pt.value}
                        type="button"
                        onClick={() => field.onChange(pt.value)}
                        className={`py-3.5 rounded-2xl text-[14px] font-bold transition-all ${field.value === pt.value ? SEL : UNSEL}`}
                      >
                        {pt.label}
                      </button>
                    ))}
                  </div>
                </FieldRow>
              )}
            />

            {/* 개발품 안내 배너 */}
            {selectedProductType === "개발" && (
              <div className="mx-5 mb-1 mt-0 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 flex items-start gap-2.5">
                <span className="text-amber-500 text-[16px] leading-none mt-0.5">⚠</span>
                <div>
                  <p className="text-[12px] font-semibold text-amber-700">개발품 부적합 보고</p>
                  <p className="text-[11px] text-amber-600 mt-0.5 leading-relaxed">
                    접수 후 연구소 담당자에게 자동으로 전파됩니다.
                  </p>
                </div>
              </div>
            )}

            {/* ── 등록자 정보 ── */}
            <FormField
              control={form.control}
              name="registrantName"
              render={({ field }) => (
                <FieldRow label="등록자 이름" required error={form.formState.errors.registrantName?.message}>
                  <input
                    placeholder="성명을 입력하세요"
                    className="w-full text-[15px] text-[#191F28] placeholder-[#BEC5CC] outline-none bg-transparent font-medium"
                    {...field}
                  />
                </FieldRow>
              )}
            />

            <FormField
              control={form.control}
              name="factory"
              render={({ field }) => (
                <FieldRow label="공장 선택" required error={form.formState.errors.factory?.message} dataTour="submit-factory">
                  <div className="grid grid-cols-2 gap-2">
                    {FACTORY_OPTIONS.map((f) => (
                      <button
                        key={f.value}
                        type="button"
                        onClick={() => field.onChange(f.value)}
                        className={`py-3.5 rounded-2xl text-[14px] font-bold transition-all ${field.value === f.value ? SEL : UNSEL}`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </FieldRow>
              )}
            />

            <FormField
              control={form.control}
              name="processName"
              render={({ field }) => (
                <FieldRow label="등록자 공정" required error={form.formState.errors.processName?.message}>
                  {processes.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {processes.map((p) => (
                        <button
                          key={p.processCd}
                          type="button"
                          onClick={() => {
                            field.onChange(p.processNm);
                          }}
                          className={`px-3.5 py-2 min-h-[44px] rounded-full text-[13px] border-2 transition-all flex items-center ${field.value === p.processNm ? CHIP_SEL : CHIP_UNSEL}`}
                        >
                          {p.processNm}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[13px] text-[#BEC5CC]">
                      {!selectedFactory
                        ? "공장을 먼저 선택해주세요"
                        : processesFetched
                          ? "사용 중인 공정이 없습니다. 관리자에게 공정 추가를 요청해주세요."
                          : "공정 로딩 중…"}
                    </p>
                  )}
                </FieldRow>
              )}
            />


            {/* ── 부적합 기본 정보 ── */}
            <GroupDivider title="부적합 기본 정보" />

            {/* ERP 제품 검색 */}
            <div data-tour="submit-item" className="px-5 py-4 border-b border-[#F2F4F6]">
              <div className="mb-3">
                <p className="text-[13px] font-semibold text-[#191F28] mb-0.5">제품 정보 조회</p>
                <p className="text-[11px] text-[#8B95A1]">품목명·품번·거래처 + 품목그룹 조합 — 유사도 순 후보, 선택하면 자동 입력</p>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={erpSearchProduct}
                  onChange={e => setErpSearchProduct(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && searchErpByProduct()}
                  placeholder="품목명/품번/거래처"
                  className="flex-1 h-11 rounded-xl bg-[#F8F9FA] px-3 text-[14px] outline-none text-[#191F28] placeholder-[#BEC5CC] border-2 border-transparent focus:border-[#1A1A1A]"
                />
                <input
                  type="text"
                  value={erpSearchHogi}
                  onChange={e => setErpSearchHogi(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && searchErpByProduct()}
                  placeholder="호기"
                  className="w-20 h-11 rounded-xl bg-[#F8F9FA] px-3 text-[14px] outline-none text-[#191F28] placeholder-[#BEC5CC] border-2 border-transparent focus:border-[#1A1A1A] text-center"
                />
                <button
                  type="button"
                  onClick={searchErpByProduct}
                  disabled={erpSearchLoading || (!erpSearchProduct.trim() && !erpSearchGroup.trim() && !erpSearchHogi.trim())}
                  className="h-11 px-4 rounded-xl bg-[#1A1A1A] text-white text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-40 shrink-0"
                >
                  {erpSearchLoading
                    ? <Loader2 className="h-4 w-4 animate-spin" />
                    : <Search className="h-4 w-4" />
                  }
                  조회
                </button>
              </div>
              <div className="mt-2">
                <input
                  type="text"
                  value={erpSearchGroup}
                  onChange={e => setErpSearchGroup(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && searchErpByProduct()}
                  placeholder="품목그룹명 (예: T-380N, SD-25) — 위 필드와 조합"
                  className="w-full h-10 rounded-xl bg-[#F8F9FA] px-3 text-[13px] outline-none text-[#191F28] placeholder-[#BEC5CC] border-2 border-transparent focus:border-[#1A1A1A]"
                />
              </div>

              {erpSearchResult && (
                <div className="mt-3">
                  {erpSearchResult.ok ? (
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-bold text-[14px] text-[#191F28] truncate">{erpSearchResult.itemCode}</p>
                        <p className="text-[12px] text-[#4E5968] mt-0.5 truncate">{erpSearchResult.modelName}</p>
                        <div className="flex gap-3 mt-1 flex-wrap">
                          {erpSearchResult.itemGroup && (
                            <span className="text-[11px] text-[#8B95A1]">품목그룹 {erpSearchResult.itemGroup}</span>
                          )}
                          {erpSearchResult.factory && (
                            <span className="text-[11px] text-[#8B95A1]">공장 {erpSearchResult.factory}</span>
                          )}
                          {erpSearchResult.shipmentUnit && (
                            <span className="text-[11px] text-[#8B95A1]">호기 {erpSearchResult.shipmentUnit}</span>
                          )}

                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => fillFromErp(erpSearchResult!)}
                        className="shrink-0 px-3 py-2 bg-[#1A1A1A] text-white text-[12px] font-bold rounded-xl min-h-[44px]"
                      >
                        이대로<br/>입력
                      </button>
                    </div>
                  ) : erpSearchResult.candidates && erpSearchResult.candidates.length > 0 ? (
                    <div className="rounded-xl border border-[#E5E8EB] overflow-hidden">
                      <div className="px-3 py-2 bg-[#F8F9FA] flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-[#4E5968]">
                          {erpSearchResult.candidates.length}건 검색됨
                        </span>
                        <span className="text-[11px] text-[#8B95A1]">항목을 선택하면 자동 입력됩니다</span>
                      </div>
                      <div className="max-h-52 overflow-y-auto divide-y divide-[#F2F4F6]">
                        {erpSearchResult.candidates.map(c => (
                          <button
                            key={c.code}
                            type="button"
                            onClick={() => fillFromErp(c)}
                            className="w-full px-3 py-3 text-left hover:bg-[#F8F9FA] active:bg-[#F2F4F6] transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[13px] text-[#191F28] truncate">{c.code}</span>
                              {typeof c.score === "number" && c.score > 0 && (
                                <span className="text-[10px] text-[#8B95A1] shrink-0 tabular-nums">{(c.score * 100).toFixed(0)}%</span>
                              )}
                            </div>
                            <span className="text-[12px] text-[#8B95A1] block truncate">{c.name}</span>
                            <span className="text-[11px] text-[#BEC5CC]">{c.category}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-[12px] text-amber-700">
                      {erpSearchResult.reason ?? "검색 결과가 없습니다. 직접 입력해주세요."}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setErpSearchResult(null);
                      setErpSearchProduct("");
                      setErpSearchGroup("");
                      setErpSearchHogi("");
                      form.setFocus(selectedFactory === "화성" ? "modelName" : "itemCode");
                    }}
                    className="mt-2 w-full min-h-[48px] rounded-xl border border-[#E5E8EB] bg-white text-[13px] font-semibold text-[#4E5968]"
                  >
                    알맞은 항목 없음 · 직접 입력
                  </button>
                </div>
              )}
            </div>

            {/* 품목 필드 — 공장별 분기 (2026-11 화성 업무개선 미팅 반영) */}
            {selectedFactory === "화성" ? (
              <>
                {/* 화성: 제품품번 숨김. 기종명 필수 + 부품명 필수 + 부품코드 선택. */}
                <FormField
                  control={form.control}
                  name="modelName"
                  render={({ field }) => (
                    <FieldRow label="기종명" required error={form.formState.errors.modelName?.message as string | undefined}>
                      <input
                        placeholder="예: SB-100, JD-1400E, 실린더바디"
                        className="w-full text-[15px] text-[#191F28] placeholder-[#BEC5CC] outline-none bg-transparent font-medium"
                        {...field}
                      />
                    </FieldRow>
                  )}
                />
                <FormField
                  control={form.control}
                  name="partName"
                  render={({ field }) => (
                    <FieldRow label="부품명" required error={form.formState.errors.partName?.message as string | undefined}>
                      <input
                        placeholder="예: 로드핀, 실린더 커버, 플레이트"
                        className="w-full text-[15px] text-[#191F28] placeholder-[#BEC5CC] outline-none bg-transparent font-medium"
                        {...field}
                      />
                    </FieldRow>
                  )}
                />
                <FormField
                  control={form.control}
                  name="partCode"
                  render={({ field }) => (
                    <FieldRow label="부품코드">
                      <input
                        placeholder="알면 입력 · 모르면 비워두면 QC 가 보완"
                        className="w-full text-[15px] text-[#191F28] placeholder-[#BEC5CC] outline-none bg-transparent font-medium"
                        {...field}
                      />
                    </FieldRow>
                  )}
                />
                <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-100 text-[11px] text-amber-800 leading-relaxed">
                  ℹ 품목코드가 없으면 <strong>기종명</strong>이 임시로 등록되고, 품질에서 정확한 코드로 보완합니다.
                </div>
              </>
            ) : (
              <>
                {/* 아산 등: 제품품번 필수 (ERP 조회 자동 or 수기), 제품명은 참고용 선택. */}
                <FormField
                  control={form.control}
                  name="itemCode"
                  render={({ field }) => (
                    <FieldRow label="제품품번" required error={form.formState.errors.itemCode?.message as string | undefined}>
                      <input
                        type="text"
                        placeholder="제품품번을 입력하세요"
                        className="w-full text-[15px] text-[#191F28] placeholder-[#BEC5CC] outline-none bg-transparent font-medium"
                        {...field}
                      />
                    </FieldRow>
                  )}
                />
                <FormField
                  control={form.control}
                  name="modelName"
                  render={({ field }) => (
                    <FieldRow label="제품명">
                      <input
                        placeholder="제품명을 입력하세요"
                        className="w-full text-[15px] text-[#191F28] placeholder-[#BEC5CC] outline-none bg-transparent font-medium"
                        {...field}
                      />
                    </FieldRow>
                  )}
                />
              </>
            )}

            <FormField
              control={form.control}
              name="shipmentUnit"
              render={({ field }) => (
                <FieldRow label="출하호기">
                  <input
                    placeholder="예: 1호기, 2호기, LOT-001"
                    className="w-full text-[15px] text-[#191F28] placeholder-[#BEC5CC] outline-none bg-transparent font-medium"
                    {...field}
                  />
                </FieldRow>
              )}
            />


            <div className="px-5 py-4 border-b border-[#F2F4F6] grid grid-cols-2 gap-6">
              <FormField
                control={form.control}
                name="occurrenceDate"
                render={({ field }) => (
                  <div>
                    <p className="text-[13px] font-semibold text-[#191F28] mb-2.5">발생일</p>
                    <input
                      type="date"
                      className="text-[14px] text-[#191F28] outline-none bg-transparent font-medium w-full"
                      {...field}
                    />
                  </div>
                )}
              />
              <div>
                <p className="text-[13px] font-semibold text-[#191F28] mb-2.5">입력일</p>
                <p className="text-[14px] text-[#8B95A1] font-medium">{todayStr()}</p>
              </div>
            </div>

            {/* ── 부적합 상세 ── */}
            <GroupDivider title="부적합 상세" />

            <div className="px-5 py-4 border-b border-[#F2F4F6] grid grid-cols-2 gap-6">
              <FormField
                control={form.control}
                name="defectQty"
                render={({ field }) => (
                  <div>
                    <div className="flex items-center justify-between mb-2.5">
                      <span className="text-[13px] font-semibold text-[#191F28]">부적합 수량</span>
                    </div>
                    <input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      placeholder="0"
                      className="w-full text-[15px] text-[#191F28] placeholder-[#BEC5CC] outline-none bg-transparent font-medium"
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value)}
                    />
                  </div>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FieldRow label="부적합 현상" required error={form.formState.errors.description?.message}>
                  <textarea
                    placeholder="발생한 부적합 현상을 상세히 기술해주세요"
                    rows={4}
                    className="w-full text-[15px] text-[#191F28] placeholder-[#BEC5CC] outline-none bg-transparent resize-none font-medium leading-relaxed"
                    {...field}
                  />
                </FieldRow>
              )}
            />

            {/* ── 첨부파일 ── */}
            <GroupDivider title="첨부파일" />

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={handleAttachmentSelect}
            />
            <input
              ref={videoInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/*"
              multiple
              className="hidden"
              onChange={handleAttachmentSelect}
              data-testid="input-video"
            />

            <FieldRow
              label={`사진·동영상 ${attachments.length > 0 ? `(${attachments.length}/${MAX_ATTACHMENTS})` : ""}`}
              dataTour="submit-photo"
            >
              <div className="space-y-3">
                {attachments.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {attachments.map((a, idx) => (
                      <div key={a.preview} className="relative aspect-square rounded-xl overflow-hidden bg-black">
                        {a.kind === "video" ? (
                          <>
                            <video
                              src={`${a.preview}#t=0.1`}
                              muted
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute bottom-1 left-1 flex items-center gap-1 bg-black/60 text-white rounded-full px-1.5 py-0.5 text-[10px] font-semibold">
                              <Video className="h-3 w-3" />
                              {formatBytes(a.file.size)}
                            </div>
                          </>
                        ) : (
                          <img src={a.preview} alt={`사진 ${idx + 1}`} className="w-full h-full object-cover" />
                        )}
                        <button
                          type="button"
                          onClick={() => removeAttachment(idx)}
                          disabled={isUploading}
                          aria-label="첨부 삭제"
                          className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {attachments.length < MAX_ATTACHMENTS && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex items-center gap-3 bg-[#F2F4F6] rounded-2xl px-4 py-3.5 text-[#8B95A1] active:bg-[#E5E8EB] transition-colors"
                    >
                      <div className="w-9 h-9 rounded-full bg-white flex items-center justify-center flex-shrink-0">
                        <Camera className="h-4.5 w-4.5 text-[#4E5968]" />
                      </div>
                      <div className="text-left">
                        <p className="text-[14px] font-semibold text-[#191F28]">사진 추가</p>
                        <p className="text-[12px] text-[#8B95A1]">카메라·갤러리</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      className="flex items-center gap-3 bg-[#F2F4F6] rounded-2xl px-4 py-3.5 text-[#8B95A1] active:bg-[#E5E8EB] transition-colors"
                      data-testid="button-add-video"
                    >
                      <div className="w-9 h-9 rounded-full bg-white flex items-center justify-center flex-shrink-0">
                        <Video className="h-4.5 w-4.5 text-[#4E5968]" />
                      </div>
                      <div className="text-left">
                        <p className="text-[14px] font-semibold text-[#191F28]">동영상 추가</p>
                        <p className="text-[12px] text-[#8B95A1]">소음·작동 상태</p>
                      </div>
                    </button>
                  </div>
                )}
                <p className="text-[11px] text-[#8B95A1] leading-relaxed">
                  사진·동영상 합쳐서 최대 {MAX_ATTACHMENTS}개 · 동영상은 1개당 {formatBytes(uploadLimits.maxVideoBytes)}까지 (MP4·MOV·WEBM)
                  {videoCount > 0 && <> · 현재 사진 {photoCount}장, 동영상 {videoCount}개</>}
                </p>
              </div>
            </FieldRow>

            {uploadProgress && uploadProgress.total > 0 && (
              <div className="py-3" data-testid="upload-progress">
                <div className="flex justify-between text-[12px] font-semibold text-[#4E5968] mb-1.5">
                  <span>첨부 파일 올리는 중… 창을 닫지 마세요</span>
                  <span>
                    {Math.min(100, Math.round((uploadProgress.loaded / uploadProgress.total) * 100))}% ·{" "}
                    {formatBytes(uploadProgress.loaded)} / {formatBytes(uploadProgress.total)}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#F2F4F6] overflow-hidden">
                  <div
                    className="h-full bg-[#1A1A1A] transition-[width] duration-200"
                    style={{ width: `${Math.min(100, (uploadProgress.loaded / uploadProgress.total) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {/* 모바일: 고정 버튼 + nav 높이만큼 스페이서 */}
            <div className="h-36 md:hidden" />

            {/* 데스크탑 제출 버튼 */}
            <div data-tour="submit-btn" className="hidden md:block px-5 py-5 border-t border-[#F2F4F6]">
              <button
                type="submit"
                disabled={isUploading || createReport.isPending}
                className="w-full bg-[#1A1A1A] text-white font-bold text-[16px] rounded-2xl py-4 disabled:opacity-50 active:scale-[0.98] transition-transform flex items-center justify-center gap-2"
              >
                {isUploading || createReport.isPending ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    {uploadProgress && uploadProgress.total > 0
                      ? `첨부 업로드 ${Math.min(100, Math.round((uploadProgress.loaded / uploadProgress.total) * 100))}%`
                      : "제출 중..."}
                  </>
                ) : (
                  "공정 부적합 등록 제출"
                )}
              </button>
            </div>

            {/* 모바일 고정 제출 버튼 (하단 nav 위) */}
            <div className="fixed md:hidden bottom-16 inset-x-0 z-[60] bg-white/95 backdrop-blur-sm border-t border-[#F2F4F6] px-5 py-3">
              <button
                type="submit"
                disabled={isUploading || createReport.isPending}
                className="w-full bg-[#1A1A1A] text-white font-bold text-[15px] rounded-2xl min-h-[44px] disabled:opacity-50 active:scale-[0.98] transition-transform flex items-center justify-center gap-2"
              >
                {isUploading || createReport.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {uploadProgress && uploadProgress.total > 0
                      ? `첨부 업로드 ${Math.min(100, Math.round((uploadProgress.loaded / uploadProgress.total) * 100))}%`
                      : "제출 중..."}
                  </>
                ) : (
                  "공정 부적합 등록 제출"
                )}
              </button>
            </div>

          </form>
        </Form>
      </div>
    </Layout>
  );
}
