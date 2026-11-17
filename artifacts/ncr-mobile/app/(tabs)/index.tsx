import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useCreateReport,
  useListFlawTypes,
  useListItems,
  useListPlants,
  useListProcesses,
  useRequestUploadUrl,
  useGetUploadLimits,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth";
import { useColors } from "@/hooks/useColors";
import { Ionicons, MaterialIcons } from "@expo/vector-icons";

const ACTION_DIRECTIONS = [
  "업체 방문 수정",
  "생산팀 자체 수정",
  "업체 반출 및 수정 입고",
] as const;
type ActionDirection = (typeof ACTION_DIRECTIONS)[number];

// 사진·동영상 첨부 (2026-11 화성 미팅: 소음·작동 상태 확인용 동영상, 합산 10개)
type MobileAttachment = {
  uri: string;
  kind: "image" | "video";
  mimeType: string;
  size: number | null;
  name: string;
};

const DEFAULT_LIMITS = {
  maxAttachments: 10,
  maxVideoBytes: 100 * 1024 * 1024,
  allowedVideoTypes: ["video/mp4", "video/quicktime", "video/webm"],
};

function formatMb(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))}MB`;
}

function toAttachment(asset: ImagePicker.ImagePickerAsset): MobileAttachment {
  const isVideo = asset.type === "video" || (asset.mimeType ?? "").startsWith("video/");
  const name = asset.fileName ?? asset.uri.split("/").pop() ?? (isVideo ? "video.mp4" : "photo.jpg");
  let mimeType = asset.mimeType ?? "";
  if (!mimeType) {
    const ext = name.split(".").pop()?.toLowerCase();
    mimeType = isVideo
      ? ext === "mov" ? "video/quicktime" : ext === "webm" ? "video/webm" : "video/mp4"
      : "image/jpeg";
  }
  return { uri: asset.uri, kind: isVideo ? "video" : "image", mimeType, size: asset.fileSize ?? null, name };
}

/** 서명 URL 로 PUT 업로드하며 진행률을 알려준다 (fetch 는 업로드 진행률 미지원). */
function putWithProgress(
  url: string,
  body: Blob,
  contentType: string,
  onProgress: (loaded: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(body.size);
        resolve();
      } else {
        reject(new Error(`업로드 실패 (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("네트워크 오류로 업로드에 실패했습니다."));
    xhr.send(body);
  });
}

interface FormState {
  itemCode: string;
  itemSearch: string;
  plantCd: string;
  // 2026-11 화성 공정부적합 미팅 반영: 화성(SH00)은 품번 수기 입력 생략 가능.
  // 대신 기종명·부품명 수기, 부품코드 선택. QC 가 품번 보완.
  modelName: string;
  partName: string;
  partCode: string;
  processCd: string;
  processName: string;
  flawTypeCd: string;
  defectType: string;
  actionDirection: ActionDirection | "";
  description: string;
  defectQty: string;
  attachments: MobileAttachment[];
}

const INITIAL_FORM: FormState = {
  itemCode: "",
  itemSearch: "",
  plantCd: "",
  modelName: "",
  partName: "",
  partCode: "",
  processCd: "",
  processName: "",
  flawTypeCd: "",
  defectType: "",
  actionDirection: "",
  description: "",
  defectQty: "",
  attachments: [],
};

export default function SubmitScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const topPad = Platform.OS === "web" ? 67 : insets.top;

  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [itemSearchOpen, setItemSearchOpen] = useState(false);

  // 로그인 사용자의 소속 공장(plantCd)을 자동 세팅.
  // 화성 사용자는 즉시 화성 간소화 폼이 보이게 됨.
  useEffect(() => {
    const userPlant = (user as { plantCd?: string } | null)?.plantCd;
    if (userPlant && !form.plantCd) {
      setForm((f) => ({ ...f, plantCd: userPlant }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  const scrollRef = useRef<ScrollView>(null);

  const { data: plants } = useListPlants();
  const { data: flawTypes } = useListFlawTypes();
  const { data: processes } = useListProcesses(
    form.plantCd ? { plantCd: form.plantCd } : {}
  );
  const { data: items } = useListItems(
    form.itemSearch.length >= 2
      ? { search: form.itemSearch, limit: 10 }
      : { limit: 0 }
  );

  const createReport = useCreateReport();
  const requestUploadUrl = useRequestUploadUrl();

  const { data: uploadLimitsData } = useGetUploadLimits();
  const limits = uploadLimitsData ?? DEFAULT_LIMITS;

  // 형식·용량·개수 검사 후 첨부 목록에 추가
  const addAssets = useCallback(
    (assets: ImagePicker.ImagePickerAsset[]) => {
      const rejected: string[] = [];
      const accepted: MobileAttachment[] = [];
      for (const asset of assets) {
        const a = toAttachment(asset);
        if (a.kind === "video") {
          if (!limits.allowedVideoTypes.includes(a.mimeType)) {
            rejected.push(`${a.name}: 지원하지 않는 형식 (MP4·MOV·WEBM만 가능)`);
            continue;
          }
          if (a.size != null && a.size > limits.maxVideoBytes) {
            rejected.push(`${a.name}: ${formatMb(a.size)} — 1개당 최대 ${formatMb(limits.maxVideoBytes)}. 짧게 다시 촬영해 주세요.`);
            continue;
          }
        }
        accepted.push(a);
      }
      setForm((f) => {
        const remaining = limits.maxAttachments - f.attachments.length;
        if (accepted.length > remaining) {
          rejected.push(`사진·동영상은 합쳐서 최대 ${limits.maxAttachments}개까지 첨부할 수 있습니다.`);
        }
        return { ...f, attachments: [...f.attachments, ...accepted.slice(0, Math.max(0, remaining))] };
      });
      if (rejected.length > 0) {
        Alert.alert("첨부할 수 없는 파일", rejected.join("\n"));
      }
    },
    [limits],
  );

  const pickFromLibrary = useCallback(async () => {
    const remaining = limits.maxAttachments - form.attachments.length;
    if (remaining <= 0) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      allowsMultipleSelection: true,
      selectionLimit: remaining,
      quality: 0.7,
      allowsEditing: false,
    });
    if (!result.canceled) addAssets(result.assets);
  }, [addAssets, form.attachments.length, limits.maxAttachments]);

  const capture = useCallback(
    async (kind: "image" | "video") => {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("권한 필요", "카메라 사용 권한이 필요합니다.");
        return;
      }
      const result = await ImagePicker.launchCameraAsync(
        kind === "video"
          ? {
              mediaTypes: ["videos"],
              videoMaxDuration: 60,
              videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium,
            }
          : { mediaTypes: ["images"], quality: 0.7, allowsEditing: false },
      );
      if (!result.canceled) addAssets(result.assets);
    },
    [addAssets],
  );

  // 첨부를 순서대로 올리며 전체 진행률 갱신. 실제 크기는 업로드 직전에 다시 검사한다.
  const uploadAttachments = useCallback(
    async (items: MobileAttachment[]): Promise<{ imageUrls: string[]; videoUrls: string[] }> => {
      const blobs = await Promise.all(items.map(async (a) => (await fetch(a.uri)).blob()));
      blobs.forEach((b, i) => {
        const a = items[i]!;
        if (a.kind === "video" && b.size > limits.maxVideoBytes) {
          throw new Error(`${a.name}: 동영상 용량(${formatMb(b.size)})이 한도 ${formatMb(limits.maxVideoBytes)}를 넘습니다.`);
        }
      });
      const total = blobs.reduce((sum, b) => sum + b.size, 0);
      const loadedPer = blobs.map(() => 0);
      setUploadProgress({ loaded: 0, total });
      const imageUrls: string[] = [];
      const videoUrls: string[] = [];
      for (let i = 0; i < items.length; i++) {
        const a = items[i]!;
        const blob = blobs[i]!;
        const res = await requestUploadUrl.mutateAsync({
          data: { name: a.name, contentType: a.mimeType, size: blob.size },
        });
        await putWithProgress(res.uploadURL, blob, a.mimeType, (loaded) => {
          loadedPer[i] = loaded;
          setUploadProgress({ loaded: loadedPer.reduce((x, y) => x + y, 0), total });
        });
        const url = `/api/storage${res.objectPath}`;
        if (a.kind === "video") videoUrls.push(url);
        else imageUrls.push(url);
      }
      return { imageUrls, videoUrls };
    },
    [limits.maxVideoBytes, requestUploadUrl],
  );

  const isHwaseong = form.plantCd === "SH00";

  const validate = () => {
    if (!form.plantCd) return "공장을 선택하세요.";
    if (isHwaseong) {
      // 화성: 품번은 QC 가 보완. 기종명·부품명 수기 필수.
      if (!form.modelName.trim()) return "기종명을 입력하세요.";
      if (!form.partName.trim()) return "부품명을 입력하세요.";
    } else {
      // 아산 등: 제품 품번 필수 (ERP 조회)
      if (!form.itemCode) return "품목 코드를 선택하세요.";
    }
    if (!form.processCd) return "공정을 선택하세요.";
    // 사용 중인 공정 목록에 없으면(관리자가 사용 중지 등) 다시 고르게 한다
    if (processes && !processes.some((p) => p.processCd === form.processCd)) {
      return "선택한 공정이 사용 중지되었습니다. 공정을 다시 선택하세요.";
    }
    if (!form.flawTypeCd) return "불량 유형을 선택하세요.";
    if (!form.actionDirection) return "조치 방향을 선택하세요.";
    if (!form.description.trim()) return "설명을 입력하세요.";
    return null;
  };

  const handleSubmit = async () => {
    const err = validate();
    if (err) {
      Alert.alert("입력 오류", err);
      return;
    }
    try {
      setUploading(true);
      const { imageUrls, videoUrls } = await uploadAttachments(form.attachments);

      // 화성 폴백: itemCode 가 비면 modelName, 그것도 없으면 "미정" (QC 승인 시 가드가 차단).
      // description 앞에 "[부품: X] " prepend 로 QC 목록에서 즉시 어느 부품인지 보이게.
      const effectiveItemCode = form.itemCode.trim()
        || (isHwaseong ? form.modelName.trim() : "")
        || "미정";
      const effectiveDescription = isHwaseong && form.partName.trim()
        ? `[부품: ${form.partName.trim()}] ${form.description.trim()}`
        : form.description.trim();

      await createReport.mutateAsync({
        data: {
          reportDate: new Date().toISOString(),
          itemCode: effectiveItemCode,
          modelName: form.modelName.trim() || null,
          partCode: form.partCode.trim() || null,
          processName: form.processName,
          defectType: form.defectType,
          description: effectiveDescription,
          imageUrl: imageUrls[0] ?? null,
          imageUrls: imageUrls.length > 0 ? imageUrls : null,
          videoUrls: videoUrls.length > 0 ? videoUrls : null,
          plantCd: form.plantCd,
          processCd: form.processCd,
          flawTypeCd: form.flawTypeCd,
          defectQty: form.defectQty ? parseInt(form.defectQty, 10) : null,
          registrantName: user?.username ?? null,
          actionDirection: form.actionDirection as ActionDirection,
        },
      });

      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setSubmitted(true);
      setUploading(false);
      setUploadProgress(null);
      setTimeout(() => {
        setForm(INITIAL_FORM);
        setSubmitted(false);
        scrollRef.current?.scrollTo({ y: 0, animated: true });
      }, 2000);
    } catch (e: unknown) {
      setUploading(false);
      setUploadProgress(null);
      const serverMsg = (e as { data?: { error?: string } | null })?.data?.error;
      const plainMsg = e instanceof Error && /업로드|용량|네트워크/.test(e.message) ? e.message : null;
      Alert.alert("오류", serverMsg ?? plainMsg ?? "보고서 제출에 실패했습니다. 다시 시도하세요.");
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };

  const s = makeStyles(colors, topPad);

  if (submitted) {
    return (
      <View style={[s.successScreen, { backgroundColor: colors.background }]}>
        <View style={s.successIcon}>
          <Ionicons name="checkmark" size={40} color={colors.primaryForeground} />
        </View>
        <Text style={s.successTitle}>제출 완료</Text>
        <Text style={s.successSub}>보고서가 성공적으로 등록되었습니다.</Text>
      </View>
    );
  }

  return (
    <ScrollView
      ref={scrollRef}
      style={[s.root, { backgroundColor: colors.background }]}
      contentContainerStyle={s.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={s.pageHeader}>
        <Text style={s.pageTitle}>부적합 보고서 등록</Text>
        <Text style={s.pageSubtitle}>현장에서 발생한 불량을 즉시 등록하세요</Text>
      </View>

      {/* 품목 섹션 — 공장별 분기 (2026-11 화성 업무개선 미팅 반영) */}
      {isHwaseong ? (
        <>
          <View style={s.section}>
            <Text style={s.sectionLabel}>기종명 *</Text>
            <TextInput
              style={s.selectBox}
              value={form.modelName}
              onChangeText={(v) => setForm((f) => ({ ...f, modelName: v }))}
              placeholder="예: SB-100, JD-1400E, 실린더바디"
              placeholderTextColor={colors.mutedForeground}
              testID="hw-model-name"
            />
          </View>
          <View style={s.section}>
            <Text style={s.sectionLabel}>부품명 *</Text>
            <TextInput
              style={s.selectBox}
              value={form.partName}
              onChangeText={(v) => setForm((f) => ({ ...f, partName: v }))}
              placeholder="예: 로드핀, 실린더 커버, 플레이트"
              placeholderTextColor={colors.mutedForeground}
              testID="hw-part-name"
            />
          </View>
          <View style={s.section}>
            <Text style={s.sectionLabel}>부품코드 (선택)</Text>
            <TextInput
              style={s.selectBox}
              value={form.partCode}
              onChangeText={(v) => setForm((f) => ({ ...f, partCode: v }))}
              placeholder="알면 입력, 모르면 비워두면 QC 가 보완"
              placeholderTextColor={colors.mutedForeground}
              testID="hw-part-code"
            />
          </View>
        </>
      ) : (
        <View style={s.section}>
          <Text style={s.sectionLabel}>품목 코드 *</Text>
          <Pressable
            style={s.selectBox}
            onPress={() => setItemSearchOpen((v) => !v)}
            testID="item-code-picker"
          >
            <Text
              style={form.itemCode ? s.selectText : s.selectPlaceholder}
            >
              {form.itemCode || "품목 코드 검색"}
            </Text>
            <Ionicons
              name={itemSearchOpen ? "chevron-up" : "chevron-down"}
              size={18}
              color={colors.mutedForeground}
            />
          </Pressable>
          {itemSearchOpen && (
            <View style={s.searchDropdown}>
              <TextInput
                style={s.searchInput}
                value={form.itemSearch}
                onChangeText={(v) => setForm((f) => ({ ...f, itemSearch: v }))}
                placeholder="품목명 또는 코드 입력"
                placeholderTextColor={colors.mutedForeground}
                autoFocus
                testID="item-search-input"
              />
              {items && items.length > 0 ? (
                items.map((item) => (
                  <Pressable
                    key={item.id}
                    style={s.dropdownItem}
                    onPress={() => {
                      setForm((f) => ({
                        ...f,
                        itemCode: item.code,
                        itemSearch: item.code,
                      }));
                      setItemSearchOpen(false);
                    }}
                  >
                    <Text style={s.dropdownItemCode}>{item.code}</Text>
                    <Text style={s.dropdownItemName}>{item.name}</Text>
                  </Pressable>
                ))
              ) : form.itemSearch.length >= 2 ? (
                <Text style={s.emptyDropdown}>검색 결과 없음</Text>
              ) : (
                <Text style={s.emptyDropdown}>2자 이상 입력하세요</Text>
              )}
            </View>
          )}
        </View>
      )}

      <View style={s.row}>
        <View style={[s.section, { flex: 1 }]}>
          <Text style={s.sectionLabel}>공장 *</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={s.chipRow}>
              {plants?.map((p) => (
                <Pressable
                  key={p.plantCd}
                  style={[
                    s.chip,
                    form.plantCd === p.plantCd && s.chipActive,
                  ]}
                  onPress={() =>
                    setForm((f) => ({
                      ...f,
                      plantCd: p.plantCd,
                      processCd: "",
                      processName: "",
                    }))
                  }
                >
                  <Text
                    style={[
                      s.chipText,
                      form.plantCd === p.plantCd && s.chipTextActive,
                    ]}
                  >
                    {p.plantNm}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </View>
      </View>

      {form.plantCd && (
        <View style={s.section}>
          <Text style={s.sectionLabel}>공정 *</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={s.chipRow}>
              {processes?.map((p) => (
                <Pressable
                  key={p.processCd}
                  style={[
                    s.chip,
                    form.processCd === p.processCd && s.chipActive,
                  ]}
                  onPress={() =>
                    setForm((f) => ({
                      ...f,
                      processCd: p.processCd,
                      processName: p.processNm,
                    }))
                  }
                >
                  <Text
                    style={[
                      s.chipText,
                      form.processCd === p.processCd && s.chipTextActive,
                    ]}
                  >
                    {p.processNm}
                  </Text>
                </Pressable>
              ))}
              {processes && processes.length === 0 && (
                <Text style={s.chipText}>사용 중인 공정이 없습니다. 관리자에게 요청하세요.</Text>
              )}
            </View>
          </ScrollView>
        </View>
      )}

      <View style={s.section}>
        <Text style={s.sectionLabel}>불량 유형 *</Text>
        <View style={s.chipGrid}>
          {flawTypes?.map((ft) => (
            <Pressable
              key={ft.typeCd}
              style={[
                s.chip,
                form.flawTypeCd === ft.typeCd && s.chipActive,
              ]}
              onPress={() =>
                setForm((f) => ({
                  ...f,
                  flawTypeCd: ft.typeCd,
                  defectType: ft.typeNm,
                }))
              }
            >
              <Text
                style={[
                  s.chipText,
                  form.flawTypeCd === ft.typeCd && s.chipTextActive,
                ]}
              >
                {ft.typeNm}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={s.section}>
        <Text style={s.sectionLabel}>조치 방향 *</Text>
        <View style={{ gap: 8 }}>
          {ACTION_DIRECTIONS.map((dir) => (
            <Pressable
              key={dir}
              style={[
                s.chip,
                { width: "100%", justifyContent: "flex-start", paddingHorizontal: 16, paddingVertical: 12 },
                form.actionDirection === dir && s.chipActive,
              ]}
              onPress={() => setForm((f) => ({ ...f, actionDirection: dir }))}
            >
              <Text
                style={[
                  s.chipText,
                  form.actionDirection === dir && s.chipTextActive,
                ]}
              >
                {dir}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={s.section}>
        <Text style={s.sectionLabel}>불량 수량</Text>
        <TextInput
          style={s.input}
          value={form.defectQty}
          onChangeText={(v) => setForm((f) => ({ ...f, defectQty: v }))}
          placeholder="수량 입력 (선택)"
          placeholderTextColor={colors.mutedForeground}
          keyboardType="number-pad"
          testID="defect-qty-input"
        />
      </View>

      <View style={s.section}>
        <Text style={s.sectionLabel}>설명 *</Text>
        <TextInput
          style={[s.input, s.textarea]}
          value={form.description}
          onChangeText={(v) => setForm((f) => ({ ...f, description: v }))}
          placeholder="불량 내용을 자세히 입력하세요"
          placeholderTextColor={colors.mutedForeground}
          multiline
          numberOfLines={4}
          textAlignVertical="top"
          testID="description-input"
        />
      </View>

      <View style={s.section}>
        <Text style={s.sectionLabel}>
          사진·동영상 {form.attachments.length > 0 ? `(${form.attachments.length}/${limits.maxAttachments})` : ""}
        </Text>
        {form.attachments.length > 0 && (
          <View style={s.attachGrid}>
            {form.attachments.map((a, idx) => (
              <View key={a.uri + idx} style={s.attachTile}>
                {a.kind === "video" ? (
                  <View style={[s.attachThumb, s.videoThumb]}>
                    <Ionicons name="videocam" size={26} color="#fff" />
                    <Text style={s.videoThumbText}>
                      동영상{a.size != null ? ` · ${formatMb(a.size)}` : ""}
                    </Text>
                  </View>
                ) : (
                  <Image source={{ uri: a.uri }} style={s.attachThumb} resizeMode="cover" />
                )}
                <Pressable
                  style={s.removeImageBtn}
                  disabled={uploading}
                  onPress={() =>
                    setForm((f) => ({ ...f, attachments: f.attachments.filter((_, i) => i !== idx) }))
                  }
                  testID={`remove-attachment-${idx}`}
                >
                  <Ionicons name="close" size={16} color={colors.primaryForeground} />
                </Pressable>
              </View>
            ))}
          </View>
        )}
        {form.attachments.length < limits.maxAttachments && (
          <View style={s.imageButtons}>
            {Platform.OS !== "web" && (
              <TouchableOpacity style={s.imageBtn} onPress={() => capture("image")} testID="camera-button">
                <MaterialIcons name="camera-alt" size={22} color={colors.primary} />
                <Text style={s.imageBtnText}>사진 촬영</Text>
              </TouchableOpacity>
            )}
            {Platform.OS !== "web" && (
              <TouchableOpacity style={s.imageBtn} onPress={() => capture("video")} testID="video-button">
                <Ionicons name="videocam-outline" size={22} color={colors.primary} />
                <Text style={s.imageBtnText}>동영상 촬영</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={s.imageBtn} onPress={pickFromLibrary} testID="gallery-button">
              <Ionicons name="images-outline" size={22} color={colors.primary} />
              <Text style={s.imageBtnText}>갤러리</Text>
            </TouchableOpacity>
          </View>
        )}
        <Text style={s.attachHint}>
          합쳐서 최대 {limits.maxAttachments}개 · 동영상 1개당 {formatMb(limits.maxVideoBytes)}까지 (최대 60초 촬영)
        </Text>
        {uploadProgress && uploadProgress.total > 0 && (
          <View style={s.progressWrap} testID="upload-progress">
            <Text style={s.progressText}>
              첨부 올리는 중… {Math.min(100, Math.round((uploadProgress.loaded / uploadProgress.total) * 100))}% (
              {formatMb(uploadProgress.loaded)} / {formatMb(uploadProgress.total)})
            </Text>
            <View style={s.progressTrack}>
              <View
                style={[
                  s.progressFill,
                  { width: `${Math.min(100, (uploadProgress.loaded / uploadProgress.total) * 100)}%` },
                ]}
              />
            </View>
          </View>
        )}
      </View>

      <Pressable
        style={({ pressed }) => [
          s.submitBtn,
          { opacity: pressed || uploading || createReport.isPending ? 0.75 : 1 },
        ]}
        onPress={handleSubmit}
        disabled={uploading || createReport.isPending}
        testID="submit-button"
      >
        {uploading || createReport.isPending ? (
          <ActivityIndicator color={colors.primaryForeground} />
        ) : (
          <>
            <Ionicons name="send" size={18} color={colors.primaryForeground} />
            <Text style={s.submitBtnText}>보고서 제출</Text>
          </>
        )}
      </Pressable>
    </ScrollView>
  );
}

function makeStyles(colors: ReturnType<typeof useColors>, topPad: number) {
  return StyleSheet.create({
    root: {
      flex: 1,
    },
    content: {
      paddingTop: topPad + 16,
      paddingHorizontal: 20,
      paddingBottom: 120,
      gap: 4,
    },
    pageHeader: {
      marginBottom: 20,
    },
    pageTitle: {
      fontSize: 24,
      fontFamily: "Inter_700Bold",
      color: colors.foreground,
      marginBottom: 4,
    },
    pageSubtitle: {
      fontSize: 14,
      fontFamily: "Inter_400Regular",
      color: colors.mutedForeground,
    },
    section: {
      marginBottom: 16,
    },
    row: {
      flexDirection: "row",
      gap: 12,
    },
    sectionLabel: {
      fontSize: 13,
      fontFamily: "Inter_600SemiBold",
      color: colors.foreground,
      marginBottom: 8,
    },
    selectBox: {
      height: 48,
      borderRadius: colors.radius,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    selectText: {
      fontSize: 15,
      fontFamily: "Inter_400Regular",
      color: colors.foreground,
    },
    selectPlaceholder: {
      fontSize: 15,
      fontFamily: "Inter_400Regular",
      color: colors.mutedForeground,
    },
    searchDropdown: {
      borderRadius: colors.radius,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      marginTop: 4,
      overflow: "hidden",
    },
    searchInput: {
      height: 44,
      paddingHorizontal: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      fontSize: 14,
      fontFamily: "Inter_400Regular",
      color: colors.foreground,
    },
    dropdownItem: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    dropdownItemCode: {
      fontSize: 13,
      fontFamily: "Inter_600SemiBold",
      color: colors.primary,
      minWidth: 80,
    },
    dropdownItemName: {
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: colors.foreground,
      flex: 1,
    },
    emptyDropdown: {
      padding: 14,
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: colors.mutedForeground,
      textAlign: "center",
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "nowrap",
      gap: 8,
    },
    chipGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    chipActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    chipText: {
      fontSize: 13,
      fontFamily: "Inter_500Medium",
      color: colors.foreground,
    },
    chipTextActive: {
      color: colors.primaryForeground,
    },
    input: {
      height: 48,
      borderRadius: colors.radius,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      paddingHorizontal: 14,
      fontSize: 15,
      fontFamily: "Inter_400Regular",
      color: colors.foreground,
    },
    textarea: {
      height: 100,
      paddingTop: 12,
    },
    attachGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 10,
    },
    attachTile: {
      position: "relative",
      width: "31%",
      aspectRatio: 1,
      borderRadius: colors.radius,
      overflow: "hidden",
    },
    attachThumb: {
      width: "100%",
      height: "100%",
    },
    videoThumb: {
      backgroundColor: "#111",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    videoThumbText: {
      color: "#fff",
      fontSize: 11,
      fontFamily: "Inter_600SemiBold",
    },
    attachHint: {
      marginTop: 8,
      fontSize: 12,
      color: colors.mutedForeground,
      fontFamily: "Inter_400Regular",
    },
    progressWrap: {
      marginTop: 10,
      gap: 6,
    },
    progressText: {
      fontSize: 12,
      color: colors.foreground,
      fontFamily: "Inter_600SemiBold",
    },
    progressTrack: {
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.muted,
      overflow: "hidden",
    },
    progressFill: {
      height: "100%",
      backgroundColor: colors.primary,
    },
    removeImageBtn: {
      position: "absolute",
      top: 4,
      right: 4,
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: colors.foreground,
      alignItems: "center",
      justifyContent: "center",
    },
    imageButtons: {
      flexDirection: "row",
      gap: 10,
    },
    imageBtn: {
      flex: 1,
      height: 52,
      borderRadius: colors.radius,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    imageBtnText: {
      fontSize: 14,
      fontFamily: "Inter_500Medium",
      color: colors.primary,
    },
    submitBtn: {
      height: 54,
      borderRadius: colors.radius,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 10,
      marginTop: 8,
    },
    submitBtnText: {
      fontSize: 16,
      fontFamily: "Inter_600SemiBold",
      color: colors.primaryForeground,
    },
    successScreen: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 16,
    },
    successIcon: {
      width: 80,
      height: 80,
      borderRadius: 40,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    successTitle: {
      fontSize: 24,
      fontFamily: "Inter_700Bold",
      color: colors.foreground,
    },
    successSub: {
      fontSize: 15,
      fontFamily: "Inter_400Regular",
      color: colors.mutedForeground,
    },
  });
}
