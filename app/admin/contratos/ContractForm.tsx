"use client";

import type { FormEvent, KeyboardEvent, MouseEvent, WheelEvent } from "react";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import type { Contract, TripTraveler } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { ThemedSelect } from "@/components/ui/themed-select";
import { DateInput } from "@/components/ui/date-input";
import { useContractsToast } from "./ContractsToastProvider";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";

type ContractFormProps = {
  action: (
    prevState: { submittedAt: number; error?: string; field?: "contractNumber" | "general" },
    formData: FormData
  ) => Promise<{ submittedAt: number; error?: string; field?: "contractNumber" | "general" }>;
  deleteAction?: (formData: FormData) => void;
  initialContract?: Contract;
  draftContract?: Contract | null;
  submitLabel: string;
  resetOnSubmit?: boolean;
  organizerOptions?: { value: string; label: string }[];
  suggestedContractNumber?: string;
  canEditContractNumber?: boolean;
  isEditLocked?: boolean;
};

const emptyTraveler: TripTraveler = { name: "", phone: "", contract: "" };
const emptyContractItem = { qty: "1", details: "" };
const paymentPlanTypeOptions = [
  { value: "sin_plan", label: "Sin plan" },
  { value: "contado", label: "Contado" },
  { value: "semanal", label: "Semanal" },
  { value: "quincenal", label: "Quincenal" },
  { value: "mensual", label: "Mensual" },
];
const paymentPlanTypes = paymentPlanTypeOptions.map((option) => option.value);

function getContractPaymentPlanSummary(contract?: Contract | null) {
  const metadataPlan = contract?.metadata?.paymentPlan;
  if (!metadataPlan || typeof metadataPlan !== "object" || Array.isArray(metadataPlan)) {
    return null;
  }

  const plan = metadataPlan as Record<string, unknown>;
  const frequency = String(plan.frequency ?? "").trim();
  if (!paymentPlanTypes.includes(frequency) || frequency === "sin_plan") {
    return null;
  }

  const startDate = String(plan.startDate ?? "").trim();
  const installmentCount = Number(plan.installmentCount);

  return {
    frequency,
    startDate: startDate || contract?.reservationDate || "",
    installmentCount:
      Number.isInteger(installmentCount) && installmentCount > 0
        ? String(installmentCount)
        : "1",
  };
}

const parseContractItems = (description?: string | null) => {
  if (!description) return [{ ...emptyContractItem }];
  const lines = description
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return [{ ...emptyContractItem }];

  const items: Array<{ qty: string; details: string }> = [];

  lines.forEach((line) => {
    const match = line.match(/^(\d+)\s*[xX]\s*(.+)$/);
    if (match) {
      items.push({ qty: match[1], details: match[2].trim() });
      return;
    }

    if (!items.length) {
      items.push({ qty: "1", details: line });
      return;
    }

    const last = items[items.length - 1];
    items[items.length - 1] = {
      ...last,
      details: `${last.details}\n${line}`,
    };
  });

  return items.length ? items : [{ ...emptyContractItem }];
};

const parseMoney = (value: string) => {
  const cleaned = value.replace(/[^\d.-]/g, "");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
};

const preventNumberInputWheel = (event: WheelEvent<HTMLInputElement>) => {
  event.currentTarget.blur();
};

const formatMoney = (value: string) => {
  const parsed = parseMoney(value);
  if (parsed === null) return "";
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(parsed);
};

const addDays = (date: Date, days: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

const addMonths = (date: Date, months: number) => {
  const next = new Date(date);
  const day = next.getDate();
  next.setMonth(next.getMonth() + months);
  if (next.getDate() !== day) {
    next.setDate(0);
  }
  return next;
};

const toDateOnly = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const formatPreviewDate = (value: string) => {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("es-MX", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
};

const formatCurrencyPreview = (value: number) =>
  new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
  }).format(value);

const buildPaymentPlanDates = ({
  startDate,
  endDate,
  frequency,
  installmentCount,
}: {
  startDate: string;
  endDate: string;
  frequency: string;
  installmentCount?: number;
}) => {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  if (frequency === "contado" || start >= end) return [toDateOnly(end)];

  const dates: string[] = [];
  let current = start;
  while (current < end && dates.length < 119) {
    dates.push(toDateOnly(current));
    const next =
      frequency === "mensual"
        ? addMonths(current, 1)
        : addDays(current, frequency === "quincenal" ? 14 : 7);
    if (next <= current) break;
    current = next;
  }

  const endDateOnly = toDateOnly(end);
  if (dates[dates.length - 1] !== endDateOnly) {
    dates.push(endDateOnly);
  }

  const count = Math.min(Math.max(installmentCount ?? dates.length, 1), dates.length);
  if (count >= dates.length) return dates;
  if (count === 1) return [endDateOnly];
  return [...dates.slice(0, count - 1), endDateOnly];
};

export function ContractForm({
  action,
  deleteAction,
  initialContract,
  draftContract,
  submitLabel,
  resetOnSubmit = false,
  organizerOptions = [],
  suggestedContractNumber,
  canEditContractNumber = false,
  isEditLocked = false,
}: ContractFormProps) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement | null>(null);
  const allowSubmitRef = useRef(false);
  const { push: pushToast } = useContractsToast();
  const { confirm, dialog } = useConfirmDialog();
  const seedContract = initialContract ?? draftContract ?? null;
  const isLocked = Boolean(initialContract) && isEditLocked;
  const initialTravelers = initialContract
    ? seedContract?.travelers?.length
      ? seedContract.travelers
      : [emptyTraveler]
    : [emptyTraveler];
  const [travelers, setTravelers] = useState<TripTraveler[]>(
    initialTravelers
  );
  const [contractItems, setContractItems] = useState(() =>
    parseContractItems(seedContract?.description)
  );
  const [contractNumberValue, setContractNumberValue] = useState(
    initialContract ? initialContract.contractNumber ?? "" : suggestedContractNumber ?? ""
  );
  const [titleValue, setTitleValue] = useState(
    seedContract?.title ?? seedContract?.clientName ?? ""
  );
  const [clientNameValue, setClientNameValue] = useState(
    initialContract ? seedContract?.clientName ?? seedContract?.title ?? "" : ""
  );
  const [reservationDateValue, setReservationDateValue] = useState(
    seedContract?.reservationDate ?? ""
  );
  const [departureDateValue, setDepartureDateValue] = useState(
    seedContract?.departureDate ?? ""
  );
  const [liquidationDateValue, setLiquidationDateValue] = useState(
    seedContract?.liquidationDate ?? ""
  );
  const [isLiquidationAuto, setIsLiquidationAuto] = useState(
    !seedContract?.liquidationDate ||
      seedContract?.liquidationDate === seedContract?.departureDate
  );
  const [totalPriceValue, setTotalPriceValue] = useState(
    seedContract?.totalPrice ?? ""
  );
  const [firstPaymentValue, setFirstPaymentValue] = useState(
    seedContract?.firstPayment ?? ""
  );
  const [balanceDueValue, setBalanceDueValue] = useState(
    seedContract?.balanceDue ?? ""
  );
  const [isBalanceAuto, setIsBalanceAuto] = useState(true);
  const seedPaymentPlan = getContractPaymentPlanSummary(seedContract);
  const [paymentPlanType, setPaymentPlanType] = useState(
    seedPaymentPlan?.frequency ?? "sin_plan"
  );
  const [paymentPlanStartDate, setPaymentPlanStartDate] = useState(
    seedPaymentPlan?.startDate ?? seedContract?.reservationDate ?? ""
  );
  const [paymentPlanStartTouched, setPaymentPlanStartTouched] = useState(Boolean(seedPaymentPlan));
  const [paymentPlanInstallmentCount, setPaymentPlanInstallmentCount] = useState(
    seedPaymentPlan?.installmentCount ?? "1"
  );
  const [paymentPlanCountTouched, setPaymentPlanCountTouched] = useState(Boolean(seedPaymentPlan));

  const buildFileName = () => {
    const baseTitle =
      (initialContract?.title ?? "CONTRATO")
        .toUpperCase()
        .replace(/[\\/:*?"<>|]/g, " ")
        .replace(/\s+/g, " ")
        .trim() || "CONTRATO";
    const contractNumber = String(initialContract?.contractNumber ?? "")
      .toUpperCase()
      .replace(/[\\/:*?"<>|]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^#+/, "")
      .trim();
    return contractNumber ? `${baseTitle}-#${contractNumber}` : baseTitle;
  };

  const organizerChoices = useMemo(() => {
    const seen = new Set<string>();
    const options = organizerOptions
      .map((option) => ({
        value: option.value.trim(),
        label: option.label.trim(),
      }))
      .filter((option) => option.value)
      .filter((option) => {
        if (seen.has(option.value)) return false;
        seen.add(option.value);
        return true;
      });

    const currentOrganizer = seedContract?.organizer?.trim();
    if (currentOrganizer && !seen.has(currentOrganizer)) {
      options.unshift({
        value: currentOrganizer,
        label: `${currentOrganizer} (actual)`,
      });
    }

    return options;
  }, [seedContract?.organizer, organizerOptions]);

  const normalizedTravelers = useMemo(
    () =>
      travelers.map((traveler, index) => ({
        ...traveler,
        name: index === 0 ? clientNameValue : traveler.name,
        contract: contractNumberValue || traveler.contract,
      })),
    [travelers, contractNumberValue, clientNameValue]
  );
  const travelersPayload = useMemo(
    () => JSON.stringify(normalizedTravelers),
    [normalizedTravelers]
  );
  const descriptionPayload = useMemo(
    () =>
      contractItems
        .map((item) => {
          const qty = item.qty.trim();
          const details = item.details.trim();
          if (!details) return null;
          if (qty) return `${qty}x ${details}`;
          return details;
        })
        .filter(Boolean)
        .join("\n"),
    [contractItems]
  );
  const travelerCount = normalizedTravelers.filter(
    (traveler) => traveler.name || traveler.phone || traveler.contract
  ).length;
  const autoPaymentPlanCount = useMemo(() => {
    if (paymentPlanType === "sin_plan") return 0;
    return buildPaymentPlanDates({
      startDate: paymentPlanStartDate,
      endDate: liquidationDateValue,
      frequency: paymentPlanType,
    }).length;
  }, [liquidationDateValue, paymentPlanStartDate, paymentPlanType]);
  const paymentPlanPreview = useMemo(() => {
    if (paymentPlanType === "sin_plan") return [];
    const total = parseMoney(totalPriceValue);
    const deposit = parseMoney(firstPaymentValue) ?? 0;
    const count = paymentPlanType === "contado" ? 1 : Number(paymentPlanInstallmentCount);
    const dates = buildPaymentPlanDates({
      startDate: paymentPlanStartDate,
      endDate: liquidationDateValue,
      frequency: paymentPlanType,
      installmentCount: count,
    });

    if (
      total === null ||
      deposit > total ||
      !Number.isInteger(count) ||
      count < 1 ||
      dates.length === 0
    ) {
      return [];
    }

    const balance = Math.max(total - deposit, 0);
    const actualCount = dates.length;
    const baseAmount = Math.floor((balance / actualCount) * 100) / 100;
    const totalBase = baseAmount * actualCount;
    const remainder = Number((balance - totalBase).toFixed(2));

    return dates.map((dueDate, index) => {
      return {
        number: index + 1,
        dueDate,
        amount: Number((baseAmount + (index === actualCount - 1 ? remainder : 0)).toFixed(2)),
      };
    });
  }, [
    firstPaymentValue,
    liquidationDateValue,
    paymentPlanInstallmentCount,
    paymentPlanStartDate,
    paymentPlanType,
    totalPriceValue,
  ]);

  const [passengerCountValue, setPassengerCountValue] = useState(
    initialContract
      ? seedContract?.passengerCount !== null && seedContract?.passengerCount !== undefined
        ? String(seedContract.passengerCount)
        : String(travelerCount)
      : "0"
  );
  const lastTravelerCount = useRef(travelerCount);

  useEffect(() => {
    if (passengerCountValue === String(lastTravelerCount.current)) {
      setPassengerCountValue(String(travelerCount));
    }
    lastTravelerCount.current = travelerCount;
  }, [travelerCount, passengerCountValue]);

  useEffect(() => {
    if (isLiquidationAuto) {
      setLiquidationDateValue(departureDateValue);
    }
  }, [departureDateValue, isLiquidationAuto]);

  useEffect(() => {
    if (paymentPlanStartTouched) return;
    setPaymentPlanStartDate(reservationDateValue);
  }, [paymentPlanStartTouched, reservationDateValue]);

  useEffect(() => {
    if (paymentPlanType === "sin_plan") return;
    const nextCount = paymentPlanType === "contado" ? 1 : autoPaymentPlanCount;
    if (!nextCount) return;

    const currentCount = Number(paymentPlanInstallmentCount);
    if (!paymentPlanCountTouched || !Number.isInteger(currentCount) || currentCount > nextCount) {
      setPaymentPlanInstallmentCount(String(nextCount));
    }
  }, [
    autoPaymentPlanCount,
    paymentPlanCountTouched,
    paymentPlanInstallmentCount,
    paymentPlanType,
  ]);

  useEffect(() => {
    if (!travelers.length) return;
    setTravelers((prev) => {
      const firstTraveler = prev[0];
      if (!firstTraveler) return prev;
      if (firstTraveler.name !== clientNameValue) {
        const next = [...prev];
        next[0] = { ...firstTraveler, name: clientNameValue };
        return next;
      }
      return prev;
    });
  }, [clientNameValue, travelers.length]);

  useEffect(() => {
    if (!isBalanceAuto) return;

    const total = parseMoney(totalPriceValue);
    const first = parseMoney(firstPaymentValue);

    if (total === null || first === null) {
      setBalanceDueValue("");
      return;
    }

    const computed = Math.max(total - first, 0);
    setBalanceDueValue(
      new Intl.NumberFormat("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(computed)
    );
  }, [firstPaymentValue, totalPriceValue, isBalanceAuto]);

  const handleTravelerChange = (index: number, field: keyof TripTraveler, value: string) => {
    setTravelers((prev) =>
      prev.map((traveler, currentIndex) =>
        currentIndex === index ? { ...traveler, [field]: value } : traveler
      )
    );
  };

  const handleAddTraveler = () => {
    setTravelers((prev) => [
      ...prev,
      { ...emptyTraveler, contract: contractNumberValue },
    ]);
  };

  const handleRemoveTraveler = (index: number) => {
    setTravelers((prev) => prev.filter((_, currentIndex) => currentIndex !== index));
  };

  const handleContractItemChange = (index: number, field: "qty" | "details", value: string) => {
    setContractItems((prev) =>
      prev.map((item, currentIndex) =>
        currentIndex === index ? { ...item, [field]: value } : item
      )
    );
  };

  const handleAddContractItem = () => {
    setContractItems((prev) => [...prev, { ...emptyContractItem }]);
  };

  const handleRemoveContractItem = (index: number) => {
    setContractItems((prev) =>
      prev.length === 1 ? prev : prev.filter((_, currentIndex) => currentIndex !== index)
    );
  };

  const resetFormState = () => {
    const baseContract = initialContract ?? seedContract;
    const basePaymentPlan = getContractPaymentPlanSummary(baseContract);
    if (!initialContract) {
      if (baseContract) {
        setTravelers([emptyTraveler]);
        setContractItems(parseContractItems(baseContract.description));
        setContractNumberValue(suggestedContractNumber ?? "");
        setTitleValue(baseContract.title ?? baseContract.clientName ?? "");
        setClientNameValue("");
        setReservationDateValue(baseContract.reservationDate ?? "");
        setDepartureDateValue(baseContract.departureDate ?? "");
        setLiquidationDateValue(baseContract.liquidationDate ?? "");
        setIsLiquidationAuto(
          !baseContract.liquidationDate ||
            baseContract.liquidationDate === baseContract.departureDate
        );
        setTotalPriceValue(baseContract.totalPrice ?? "");
        setFirstPaymentValue(baseContract.firstPayment ?? "");
        setBalanceDueValue(baseContract.balanceDue ?? "");
        setIsBalanceAuto(true);
        setPaymentPlanType(basePaymentPlan?.frequency ?? "sin_plan");
        setPaymentPlanStartDate(
          basePaymentPlan?.startDate ?? baseContract.reservationDate ?? ""
        );
        setPaymentPlanStartTouched(Boolean(basePaymentPlan));
        setPaymentPlanInstallmentCount(basePaymentPlan?.installmentCount ?? "1");
        setPaymentPlanCountTouched(Boolean(basePaymentPlan));
        setPassengerCountValue("0");
        return;
      }

      setTravelers([emptyTraveler]);
      setContractItems([{ ...emptyContractItem }]);
      setTitleValue("");
      setContractNumberValue(suggestedContractNumber ?? "");
      setReservationDateValue("");
      setDepartureDateValue("");
      setLiquidationDateValue("");
      setIsLiquidationAuto(true);
      setTotalPriceValue("");
      setFirstPaymentValue("");
      setBalanceDueValue("");
      setIsBalanceAuto(true);
      setPaymentPlanType("sin_plan");
      setPaymentPlanStartDate("");
      setPaymentPlanStartTouched(false);
      setPaymentPlanInstallmentCount("1");
      setPaymentPlanCountTouched(false);
      setPassengerCountValue("0");
      return;
    }

    setTravelers(initialContract.travelers?.length ? initialContract.travelers : [emptyTraveler]);
      setContractItems(parseContractItems(initialContract.description));
      setContractNumberValue(initialContract.contractNumber ?? "");
      setTitleValue(initialContract.title ?? initialContract.clientName ?? "");
      setClientNameValue(initialContract.clientName ?? initialContract.title ?? "");
      setReservationDateValue(initialContract.reservationDate ?? "");
      setDepartureDateValue(initialContract.departureDate ?? "");
      setLiquidationDateValue(initialContract.liquidationDate ?? "");
    setIsLiquidationAuto(
      !initialContract.liquidationDate ||
        initialContract.liquidationDate === initialContract.departureDate
    );
    setTotalPriceValue(initialContract.totalPrice ?? "");
    setFirstPaymentValue(initialContract.firstPayment ?? "");
    setBalanceDueValue(initialContract.balanceDue ?? "");
    setIsBalanceAuto(true);
    setPaymentPlanType(basePaymentPlan?.frequency ?? "sin_plan");
    setPaymentPlanStartDate(
      basePaymentPlan?.startDate ?? initialContract.reservationDate ?? ""
    );
    setPaymentPlanStartTouched(Boolean(basePaymentPlan));
    setPaymentPlanInstallmentCount(basePaymentPlan?.installmentCount ?? "1");
    setPaymentPlanCountTouched(Boolean(basePaymentPlan));
  };

  const handleReset = (event: FormEvent<HTMLFormElement>) => {
    resetFormState();
  };

  const handleDeleteClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const submitter = event.currentTarget;
    const label = initialContract?.title
      ? `el contrato ${initialContract.title}`
      : "este contrato";
    confirm(`Seguro que quieres eliminar ${label}?`, () => {
      pushToast("Contrato eliminado.", "info");
      allowSubmitRef.current = true;
      submitter.form?.requestSubmit(submitter);
    });
  };

  const handleCollapseForm = () => {
    const detailsElement = formRef.current?.closest("details");
    if (detailsElement && detailsElement.hasAttribute("open")) {
      detailsElement.removeAttribute("open");
      detailsElement.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  };

  const [formState, formAction] = useActionState(action, {
    submittedAt: 0,
    error: "",
    field: undefined,
  });
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isOpeningPdf, setIsOpeningPdf] = useState(false);
  const [isSendingPdf, setIsSendingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [contractNumberError, setContractNumberError] = useState<string | null>(null);
  const contractNumberToastRef = useRef<string | null>(null);

  const getSubmitConfirmMessage = () => {
    if (initialContract) return "Seguro que quieres guardar los cambios?";
    return "Seguro que quieres crear el contrato?";
  };

  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter" || event.defaultPrevented) return;

    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    if (target instanceof HTMLTextAreaElement) return;

    if (target instanceof HTMLButtonElement) {
      if (target.type === "submit") return;
      event.preventDefault();
      return;
    }

    if (target instanceof HTMLInputElement) {
      if (target.type === "submit" || target.type === "button") return;
      event.preventDefault();
      return;
    }

    event.preventDefault();
  };
  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (isLocked) {
      event.preventDefault();
      event.stopPropagation();
      pushToast("Este contrato ya no se puede editar.", "info");
      return;
    }
    const nativeEvent = event.nativeEvent as SubmitEvent | undefined;
    const submitter = nativeEvent?.submitter as HTMLButtonElement | null;
    if (submitter?.dataset.skipConfirm === "true") return;

    if (allowSubmitRef.current) {
      allowSubmitRef.current = false;
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    confirm(getSubmitConfirmMessage(), () => {
      allowSubmitRef.current = true;
      if (submitter) {
        submitter.form?.requestSubmit(submitter);
      } else {
        formRef.current?.requestSubmit();
      }
    }, {
      title: "Confirmar acción",
      confirmLabel: "Si",
      cancelLabel: "No",
      ...(initialContract
        ? {}
        : { note: "Este contrato no se podrá editar después de 36hrs." }),
    });
  };

  useEffect(() => {
    if (!resetOnSubmit) return;
    if (!formState.submittedAt) return;
    resetFormState();
    formRef.current?.reset();
  }, [formState.submittedAt, resetOnSubmit]);

  useEffect(() => {
    if (!formState.submittedAt) return;
    const message = initialContract ? "Cambios guardados." : "Contrato creado.";
    pushToast(message);
  }, [formState.submittedAt, initialContract, pushToast]);

  useEffect(() => {
    if (formState.field === "contractNumber") {
      const message = formState.error ?? null;
      setContractNumberError(message);
      if (message && contractNumberToastRef.current !== message) {
        pushToast(message, "error");
        contractNumberToastRef.current = message;
      }
      return;
    }
    setContractNumberError(null);
    contractNumberToastRef.current = null;
    if (!formState.error) return;
    pushToast(formState.error, "error");
  }, [formState.error, formState.field, pushToast]);

  const handleGeneratePdf = async () => {
    if (!initialContract) return;
    setIsGeneratingPdf(true);
    setPdfError(null);
    try {
      const response = await fetch(`/api/admin/contracts/${initialContract.id}/pdf`, {
        method: "POST",
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        setPdfError(payload.error || "No se pudo generar el PDF.");
        return;
      }
      pushToast("PDF generado.");
      router.refresh();
    } catch (error) {
      setPdfError("No se pudo generar el PDF.");
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleOpenPdf = async () => {
    if (!initialContract) return;
    setIsOpeningPdf(true);
    setPdfError(null);
    try {
      window.open(`/contratos/${initialContract.id}/pdf`, "_blank", "noopener,noreferrer");
    } catch (error) {
      setPdfError("No se pudo abrir el PDF.");
    } finally {
      setIsOpeningPdf(false);
    }
  };

  const handleSendPdf = async () => {
    if (!initialContract) return;
    setIsSendingPdf(true);
    setPdfError(null);
    try {
      const response = await fetch(`/api/admin/contracts/${initialContract.id}/pdf`, {
        method: "POST",
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        setPdfError(payload.error || "No se pudo generar el PDF.");
        return;
      }
      const payload = await response.json();
      const signedUrl = payload?.signedUrl as string | undefined;
      if (!signedUrl) {
        setPdfError("No se pudo obtener el PDF.");
        return;
      }

      const fileResponse = await fetch(signedUrl);
      if (!fileResponse.ok) {
        setPdfError("No se pudo descargar el PDF.");
        return;
      }
      const blob = await fileResponse.blob();
      const file = new File([blob], `${buildFileName()}.pdf`, {
        type: blob.type || "application/pdf",
      });

      if (
        typeof navigator !== "undefined" &&
        navigator.canShare &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          await navigator.share({
            files: [file],
            title: initialContract.title || "Contrato",
            text: "Contrato adjunto",
          });
          pushToast("PDF listo para enviar.");
          return;
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
        }
      }

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${buildFileName()}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      const message = `Adjunto contrato ${initialContract.title || ""}.`;
      const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
      window.open(whatsappUrl, "_blank", "noopener,noreferrer");
      pushToast("PDF descargado. Adjunta el archivo en WhatsApp.");
    } catch (error) {
      setPdfError("No se pudo preparar el envío.");
    } finally {
      setIsSendingPdf(false);
    }
  };

  const handleGeneratePdfClick = () => {
    if (!initialContract || isGeneratingPdf) return;
    confirm("Seguro que quieres generar el PDF?", () => {
      void handleGeneratePdf();
    }, {
      title: "Generar PDF",
      confirmLabel: "Si",
      cancelLabel: "No",
      tone: "success",
    });
  };

  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={handleFormSubmit}
      onKeyDown={handleFormKeyDown}
      onReset={handleReset}
      className={`grid gap-4 md:grid-cols-2 ${isLocked ? "opacity-75" : ""}`}
    >
      {initialContract ? <input type="hidden" name="id" value={initialContract.id} /> : null}
      <input type="hidden" name="travelers" value={travelersPayload} />
      <input type="hidden" name="description" value={descriptionPayload} />
      <input
        type="hidden"
        name="paymentPlanStartDate"
        value={paymentPlanStartDate}
      />
      <input
        type="hidden"
        name="paymentPlanInstallmentCount"
        value={paymentPlanType === "contado" ? "1" : paymentPlanInstallmentCount}
      />

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Título del contrato
        </label>
        <input
          name="title"
          required
          value={titleValue}
          onChange={(event) => setTitleValue(event.target.value)}
          placeholder="Nombre completo"
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Número de contrato
        </label>
        <input
          name="contractNumber"
          value={contractNumberValue}
          onChange={(event) => {
            setContractNumberValue(event.target.value.replace(/[^\d]/g, ""));
            setContractNumberError(null);
            contractNumberToastRef.current = null;
          }}
          placeholder="#00-00"
          inputMode="numeric"
          readOnly={!canEditContractNumber}
          aria-readonly={!canEditContractNumber}
          className={`w-full rounded-2xl border px-4 py-3 text-sm ${
            contractNumberError
              ? "border-rose-300 text-rose-700 focus-visible:border-rose-400 focus-visible:ring-2 focus-visible:ring-rose-200"
              : "border-slate-200"
          }`}
        />
        {canEditContractNumber && suggestedContractNumber ? (
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
            Folio sugerido: {suggestedContractNumber}
          </p>
        ) : null}
        {canEditContractNumber &&
        suggestedContractNumber &&
        contractNumberValue &&
        contractNumberValue !== suggestedContractNumber ? (
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-500">
            Estás usando un folio distinto al sugerido.
          </p>
        ) : null}
        {contractNumberError ? (
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-rose-500">
            {contractNumberError}
          </p>
        ) : null}
        {!canEditContractNumber ? (
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
            Se asigna automáticamente
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Fecha de reserva
        </label>
        <DateInput
          name="reservationDate"
          label="Fecha de reserva"
          required
          value={reservationDateValue}
          onChange={setReservationDateValue}
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Nombre del cliente
        </label>
        <input
          name="clientName"
          required
          value={clientNameValue}
          onChange={(event) => setClientNameValue(event.target.value)}
          placeholder="Nombre del cliente"
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Destino
        </label>
        <input
          name="destination"
          required
          defaultValue={seedContract?.destination ?? ""}
          placeholder="Cancún"
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Subtítulo
        </label>
        <input
          name="subtitle"
          defaultValue={
            typeof seedContract?.metadata?.subtitle === "string" ? seedContract.metadata.subtitle : ""
          }
          placeholder="Agrega un subtitulo"
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Agencia
        </label>
        <ThemedSelect
          name="agency"
          defaultValue={seedContract?.agency ?? ""}
          placeholder="Selecciona una agencia"
          options={[
            { value: "AlvVaz Aviación", label: "AlvVaz Aviación" },
            { value: "AlvVaz Oriente", label: "AlvVaz Oriente" },
          ]}
          buttonClassName="admin-select w-full rounded-2xl border border-brand-200 bg-gradient-to-b from-white to-brand-50/40 px-4 py-3 text-sm text-brand-900 shadow-sm"
          selectClassName="admin-select w-full rounded-2xl border border-brand-200 bg-gradient-to-b from-white to-brand-50/40 px-4 py-3 text-sm text-brand-900 shadow-sm"
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Hotel
        </label>
        <input
          name="hotel"
          defaultValue={seedContract?.hotel ?? ""}
          placeholder="Hotel seleccionado"
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Proveedor
        </label>
        <input
          name="supplier"
          defaultValue={seedContract?.supplier ?? ""}
          placeholder="Proveedor"
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Quién organizó / vendió
        </label>
        {organizerChoices.length > 0 ? (
          <ThemedSelect
            name="organizer"
            defaultValue={seedContract?.organizer ?? ""}
            placeholder="Selecciona un usuario"
            options={organizerChoices}
          />
        ) : (
          <input
            name="organizer"
            defaultValue={seedContract?.organizer ?? ""}
            placeholder="Asesor o agencia"
            className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
          />
        )}
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Número de pasajeros
        </label>
        <input
          type="number"
          min={0}
          name="passengerCount"
          value={passengerCountValue}
          onChange={(event) => setPassengerCountValue(event.target.value)}
          onWheel={preventNumberInputWheel}
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
        <p className="text-xs text-slate-500">
          Se actualiza con la lista; puedes ajustar si aún no tienes todos los nombres.
        </p>
      </div>

      <div className="space-y-2 md:col-span-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Pasajeros en lista ({travelerCount})
        </label>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <div className="space-y-3">
            {travelers.map((traveler, index) => (
              <div key={index} className="grid gap-3 md:grid-cols-3">
                <input
                  placeholder="Nombre"
                  value={index === 0 ? clientNameValue : traveler.name}
                  onChange={(event) =>
                    index === 0
                      ? null
                      : handleTravelerChange(index, "name", event.target.value)
                  }
                  readOnly={index === 0}
                  className={
                    index === 0
                      ? "w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600"
                      : "w-full rounded-2xl border border-slate-200 px-3 py-2 text-sm"
                  }
                />
                <input
                  placeholder="Teléfono"
                  value={traveler.phone}
                  onChange={(event) => handleTravelerChange(index, "phone", event.target.value)}
                  className="w-full rounded-2xl border border-slate-200 px-3 py-2 text-sm"
                />
                <div className="flex gap-2">
                  <input
                    placeholder="Contrato / referencia"
                    value={contractNumberValue}
                    readOnly
                    className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600"
                  />
                  {travelers.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => handleRemoveTraveler(index)}
                      className="rounded-full border border-slate-200 px-3 text-xs font-semibold uppercase tracking-[0.2em] text-slate-500"
                    >
                      -
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={handleAddTraveler}
            className="mt-3 rounded-full border border-brand-200 px-4 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-brand-700"
          >
            + Agregar persona
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Fecha de inicio
        </label>
        <DateInput
          name="departureDate"
          label="Fecha de inicio"
          value={departureDateValue}
          onChange={setDepartureDateValue}
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Fecha de regreso
        </label>
        <DateInput
          name="returnDate"
          label="Fecha de regreso"
          defaultValue={seedContract?.returnDate ?? ""}
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="md:col-span-2 space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Descripción de lo contratado y costos
        </label>
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="grid md:grid-cols-[minmax(0,1fr)_220px]">
            <div className="border-b border-slate-200 md:border-b-0 md:border-r">
              <div className="grid grid-cols-[90px_minmax(0,1fr)] bg-slate-50 text-xs font-semibold uppercase tracking-[0.2em] text-slate-600">
                <div className="border-r border-slate-200 px-3 py-2">Cant.</div>
                <div className="px-3 py-2">Descripción de lo contratado</div>
              </div>
              <div className="divide-y divide-slate-200">
                {contractItems.map((item, index) => (
                  <div key={index} className="grid grid-cols-[90px_minmax(0,1fr)]">
                    <div className="border-r border-slate-200 px-3 py-3">
                      <div className="flex flex-col gap-2">
                        <input
                          type="number"
                          min={1}
                          value={item.qty}
                          onChange={(event) =>
                            handleContractItemChange(index, "qty", event.target.value)
                          }
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                        />
                        {contractItems.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => handleRemoveContractItem(index)}
                            className="rounded-full border border-slate-200 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500"
                          >
                            Quitar
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div className="px-3 py-3">
                      <textarea
                        value={item.details}
                        onChange={(event) =>
                          handleContractItemChange(index, "details", event.target.value)
                        }
                        placeholder="Describe el paquete, habitaciones, vuelos, traslados..."
                        className="min-h-[110px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="border-t border-slate-200 px-3 py-3">
                <button
                  type="button"
                  onClick={handleAddContractItem}
                  className="rounded-full border border-brand-200 px-4 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-brand-700"
                >
                  + Agregar item
                </button>
              </div>
            </div>
            <div className="px-4 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-600">
                Costos
              </p>
              <div className="mt-3 flex flex-col gap-3">
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                    Precio neto
                  </p>
                  <input
                    name="totalPrice"
                    value={totalPriceValue}
                    onChange={(event) => {
                      setTotalPriceValue(event.target.value);
                      setIsBalanceAuto(true);
                    }}
                    onBlur={(event) => setTotalPriceValue(formatMoney(event.target.value))}
                    placeholder="MXN"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-right"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                    Primer pago
                  </p>
                  <input
                    name="firstPayment"
                    value={firstPaymentValue}
                    onChange={(event) => {
                      setFirstPaymentValue(event.target.value);
                      setIsBalanceAuto(true);
                    }}
                    onBlur={(event) => setFirstPaymentValue(formatMoney(event.target.value))}
                    placeholder="MXN"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-right"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                    Resto por pagar
                  </p>
                  <input
                    name="balanceDue"
                    value={balanceDueValue}
                    onChange={(event) => {
                      setBalanceDueValue(event.target.value);
                      setIsBalanceAuto(false);
                    }}
                    onBlur={(event) => setBalanceDueValue(formatMoney(event.target.value))}
                    placeholder="MXN"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-right"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Liquidación del viaje
        </label>
        <DateInput
          name="liquidationDate"
          label="Liquidación del viaje"
          value={liquidationDateValue}
          onChange={(value) => {
            setLiquidationDateValue(value);
            setIsLiquidationAuto(false);
          }}
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      <div className="flex flex-wrap items-center gap-4 text-sm text-slate-600">
        {(() => {
          const currentStatus =
            seedContract?.status ??
            (seedContract?.isPaid ? "paid" : seedContract?.isSigned ? "signed" : "");
          return (
            <>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="status"
                  value="signed"
                  defaultChecked={currentStatus === "signed"}
                />
                Firmado
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="status"
                  value="paid"
                  defaultChecked={currentStatus === "paid"}
                />
                Pagado
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="status"
                  value="pending"
                  defaultChecked={currentStatus === "pending"}
                />
                Pendiente
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="status"
                  value="canceled"
                  defaultChecked={currentStatus === "canceled"}
                />
                Cancelado
              </label>
            </>
          );
        })()}
      </div>

      <div className="md:col-span-2 space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Plan de pagos
        </label>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                Tipo
              </p>
              <ThemedSelect
                name="paymentPlanType"
                value={paymentPlanType}
                onChange={(value) => {
                  setPaymentPlanType(value);
                  setPaymentPlanCountTouched(false);
                  if (value === "contado") {
                    setPaymentPlanInstallmentCount("1");
                  }
                }}
                options={paymentPlanTypeOptions}
              />
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                Inicio de pagos
              </p>
              <DateInput
                label="Inicio de pagos"
                value={paymentPlanStartDate}
                onChange={(value) => {
                  setPaymentPlanStartDate(value);
                  setPaymentPlanStartTouched(true);
                  setPaymentPlanCountTouched(false);
                }}
                disabled={paymentPlanType === "sin_plan"}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                  Pagos
                </p>
                {paymentPlanType !== "sin_plan" && paymentPlanType !== "contado" ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (paymentPlanCountTouched) {
                        setPaymentPlanInstallmentCount(String(Math.max(autoPaymentPlanCount, 1)));
                        setPaymentPlanCountTouched(false);
                        return;
                      }
                      setPaymentPlanCountTouched(true);
                    }}
                    className="text-[10px] font-semibold uppercase tracking-[0.16em] text-brand-600"
                  >
                    {paymentPlanCountTouched ? "Auto" : "Ajustar"}
                  </button>
                ) : null}
              </div>
              <input
                type="number"
                min={1}
                max={Math.max(autoPaymentPlanCount, 1)}
                value={paymentPlanType === "contado" ? "1" : paymentPlanInstallmentCount}
                onChange={(event) => {
                  setPaymentPlanInstallmentCount(event.target.value);
                  setPaymentPlanCountTouched(true);
                }}
                disabled={paymentPlanType === "sin_plan" || paymentPlanType === "contado"}
                readOnly={!paymentPlanCountTouched}
                onWheel={preventNumberInputWheel}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm read-only:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
          </div>

          {paymentPlanType !== "sin_plan" ? (
            <div className="mt-4 border-t border-slate-200 pt-4">
              {paymentPlanPreview.length > 0 ? (
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                  {paymentPlanPreview.slice(0, 8).map((installment) => (
                    <div
                      key={installment.number}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
                    >
                      <div className="font-semibold text-brand-950">
                        Pago #{installment.number}
                      </div>
                      <div>{formatPreviewDate(installment.dueDate)}</div>
                      <div>{formatCurrencyPreview(installment.amount)}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Completa monto total, primer pago, fecha de reserva y liquidación para ver el calendario.
                </p>
              )}
              {paymentPlanPreview.length > 8 ? (
                <p className="mt-2 text-xs text-slate-500">
                  Mostrando 8 de {paymentPlanPreview.length} pagos.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="md:col-span-2 space-y-2">
        <label className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
          Notas
        </label>
        <textarea
          name="notes"
          defaultValue={seedContract?.notes ?? ""}
          placeholder="Agrega cláusulas, observaciones o notas internas."
          className="min-h-[120px] w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
        />
      </div>

      {isLocked ? (
        <p className="md:col-span-2 text-[11px] uppercase tracking-[0.18em] text-slate-400">
          Edicion disponible solo durante los primeros 3 dias para rol admin.
        </p>
      ) : null}

      {initialContract ? (
        <div className="md:col-span-2 rounded-2xl border border-brand-200 bg-white/70 p-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
                Contratos PDF
              </p>
              <p className="text-xs text-slate-600">
                Genera un PDF listo para enviar al cliente.
              </p>
            </div>
            <div className="flex sm:justify-end sm:pt-3">
              <button
                type="button"
                onClick={handleGeneratePdfClick}
                disabled={isGeneratingPdf}
                className="inline-flex items-center gap-2 rounded-full border border-brand-300 px-4 py-2.5 text-xs font-semibold uppercase leading-none tracking-[0.2em] text-brand-700 transition hover:border-brand-400"
              >
                {isGeneratingPdf ? (
                  <span
                    aria-hidden="true"
                    className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
                  />
                ) : null}
                {isGeneratingPdf ? "Generando..." : "Generar PDF"}
              </button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-600">
            {initialContract.storagePath ? (
              <>
                <button
                  type="button"
                  onClick={handleOpenPdf}
                  disabled={isOpeningPdf}
                  className="rounded-full border border-brand-200 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-700"
                >
                  {isOpeningPdf ? "Abriendo..." : "Ver PDF"}
                </button>
                <button
                  type="button"
                  onClick={handleSendPdf}
                  disabled={isSendingPdf}
                  className="rounded-full border border-brand-200 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-700"
                >
                  {isSendingPdf ? "Enviando..." : "Enviar"}
                </button>
              </>
            ) : (
              <span className="rounded-full border border-slate-200 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500">
                Aún no se genera PDF
              </span>
            )}
            {pdfError ? <span className="text-rose-600">{pdfError}</span> : null}
          </div>
        </div>
      ) : null}

      <div className="md:col-span-2 flex flex-wrap items-center justify-end gap-3">
        <Button
          type="button"
          variant="secondary"
          onClick={handleCollapseForm}
          className="border-brand-200 text-brand-700 hover:border-brand-300 hover:text-brand-900"
        >
          Cerrar
        </Button>
        <Button type="submit" disabled={isLocked}>{submitLabel}</Button>
        {deleteAction ? (
          <Button
            type="submit"
            formAction={deleteAction}
            variant="subtle"
            className="border border-rose-300 bg-rose-50 text-rose-700 shadow-sm hover:border-rose-400 hover:text-rose-800"
            data-skip-confirm="true"
            onClick={handleDeleteClick}
            disabled={isLocked}
          >
            Eliminar
          </Button>
        ) : null}
      </div>
      {dialog}
    </form>
  );
}
