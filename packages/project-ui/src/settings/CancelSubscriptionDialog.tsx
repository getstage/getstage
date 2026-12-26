export function CancelSubscriptionDialog({
  planName,
  accessUntil,
  onClose,
  onConfirm,
  error,
  isCancelling,
}: {
  planName: string;
  accessUntil: string;
  onClose: () => void;
  onConfirm: () => void;
  error: string | null;
  isCancelling: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/10 p-[24px] backdrop-blur-[5px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-subscription-title"
      onClick={isCancelling ? undefined : onClose}
    >
      <div
        className="w-full max-w-[516px] rounded-[12px] bg-[#F5F5F5] p-[4px] shadow-[0_0.45px_0.5px_rgba(10,10,10,0.25)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="rounded-[8px] bg-white p-[20px] text-[#171717] shadow-[0_0.45px_0.5px_rgba(10,10,10,0.25)]">
          <h2 id="cancel-subscription-title" className="text-[15px] font-semibold leading-none">
            Cancel subscription
          </h2>
          <p className="mt-[8px] text-[12px] font-normal leading-[1.5] text-[#404040]">
            You won&apos;t be charged again. You keep {planName} and its credits until {accessUntil}, then your
            account moves to the free plan. Your projects stay.
          </p>
          {error ? <p className="mt-[10px] text-[12px] font-medium text-[#b91c1c]">{error}</p> : null}

          <div className="mt-[24px] flex items-center gap-[8px]">
            <button
              type="button"
              disabled={isCancelling}
              onClick={onClose}
              className="rounded-[6px] bg-[#F5F5F5] px-[16px] py-[8px] text-[12px] font-medium leading-none text-[#171717] shadow-[0_0.45px_0.5px_rgba(10,10,10,0.25)] transition-colors enabled:hover:bg-[#ECECEC] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Keep subscription
            </button>
            <button
              type="button"
              disabled={isCancelling}
              onClick={onConfirm}
              className="rounded-[6px] border border-[#F87171] bg-gradient-to-b from-[#EF4444] to-[#DC2626] px-[12px] py-[8px] text-[13px] font-medium leading-none text-[#FAFAFA] shadow-[0_0.45px_0.5px_rgba(10,10,10,0.25)] transition-opacity enabled:hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40 [text-shadow:0_0.5px_1.5px_rgba(0,0,0,0.15)]"
            >
              {isCancelling ? "Cancelling..." : "Cancel subscription"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
