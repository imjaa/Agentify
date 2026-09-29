import { useState } from 'react';
import { PhoneCall, X, ArrowLeft, ArrowRight, Loader2, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PhoneInput } from '@/components/ui/phone-input';
import { triggerDemoCall } from '@/services/demoCallService';
import { getUser } from '@/services/authService';

interface DemoCallModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

const DemoCallModal = ({ isOpen, onClose, onSuccess }: DemoCallModalProps) => {
  const [step, setStep] = useState<'form' | 'confirm'>('form');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [clientName, setClientName] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<{ phoneNumber?: string; clientName?: string }>({});

  if (!isOpen) return null;

  const currentUser = getUser();
  const adminName = currentUser?.name || currentUser?.email || 'Super Admin';

  const handleValidateForm = () => {
    const errs: { phoneNumber?: string; clientName?: string } = {};

    // Validate phone number: must have at least 7 digits
    const digitsOnly = phoneNumber.replace(/\D/g, '');
    if (!phoneNumber || digitsOnly.length < 7) {
      errs.phoneNumber = 'A valid phone number is required';
    }

    if (!clientName.trim()) {
      errs.clientName = 'Client name is required';
    }

    setErrors(errs);
    if (Object.keys(errs).length === 0) {
      setStep('confirm');
    }
  };

  const handleInitiateCall = async () => {
    setLoading(true);
    try {
      await triggerDemoCall({
        phoneNumber: phoneNumber.trim(),
        clientName: clientName.trim(),
        message: message.trim() || undefined,
        tenantSlug: currentUser?.tenantSlug,
      });

      toast.success(`Demo call initiated successfully to ${clientName.trim()}!`);
      // Reset form
      setPhoneNumber('');
      setClientName('');
      setMessage('');
      setStep('form');
      setErrors({});
      onClose();
      onSuccess?.();
    } catch (err: any) {
      const errorMsg =
        err?.response?.data?.details ||
        err?.response?.data?.error ||
        err?.message ||
        'Failed to initiate demo call';
      toast.error(errorMsg);
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    if (loading) return;
    setStep('form');
    setErrors({});
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={handleClose} />

      <div className="relative w-full max-w-[690px] min-h-[600px] bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200 my-auto">
        {/* Header */}
        <div className="px-7 pt-6 pb-4 flex items-start justify-between border-b border-default">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand/10 flex items-center justify-center text-brand">
              <PhoneCall className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-semibold text-heading">
                  {step === 'form' ? 'Start Demo Call' : 'Review & Confirm Call'}
                </h2>
                <span className="text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200/60 px-2 py-0.5 rounded-full">
                  Step {step === 'form' ? '1 of 2' : '2 of 2'}
                </span>
              </div>
              <p className="text-xs text-subtle mt-0.5">
                {step === 'form'
                  ? 'Enter prospect details to showcase AgentX capabilities.'
                  : 'Verify call details before placing the outbound call.'}
              </p>
            </div>
          </div>
          <button
            onClick={handleClose}
            disabled={loading}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 transition-colors disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="px-7 py-6 space-y-5 flex-1 overflow-y-auto">
          {step === 'form' ? (
            <>
              {/* Client Name */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-heading flex items-center gap-1.5">
                  Client Name <span className="text-red-500">*</span>
                </Label>
                <Input
                  type="text"
                  placeholder="e.g. John Doe"
                  value={clientName}
                  onChange={(e) => {
                    setClientName(e.target.value);
                    if (errors.clientName) setErrors((prev) => ({ ...prev, clientName: undefined }));
                  }}
                  className={errors.clientName ? 'border-red-400 focus-visible:ring-red-400' : ''}
                />
                {errors.clientName && (
                  <p className="text-xs text-red-500">{errors.clientName}</p>
                )}
              </div>

              {/* Phone Number */}
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-heading flex items-center gap-1.5">
                  Phone Number <span className="text-red-500">*</span>
                </Label>
                <PhoneInput
                  value={phoneNumber}
                  onChange={(val) => {
                    setPhoneNumber(val);
                    if (errors.phoneNumber) setErrors((prev) => ({ ...prev, phoneNumber: undefined }));
                  }}
                  defaultCountry="us"
                />
                {errors.phoneNumber && (
                  <p className="text-xs text-red-500">{errors.phoneNumber}</p>
                )}
              </div>

              {/* Message / Context for client */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold text-heading flex items-center gap-1.5">
                    Message / Context for Client
                  </Label>
                  <span className="text-[11px] text-subtle">Optional</span>
                </div>
                <Textarea
                  placeholder="Provide specific details or points the agent should cover or mention during the demo..."
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={5}
                  className="resize-none text-xs"
                />
                <p className="text-[11px] text-subtle">
                  This context will be passed dynamically to the ElevenLabs voice agent.
                </p>
              </div>
            </>
          ) : (
            <>
              {/* Summary Review Card */}
              <div className="rounded-xl border border-default bg-gray-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-gray-200">
                  <span className="text-xs font-medium text-subtle">Target Client</span>
                  <span className="text-sm font-semibold text-heading">{clientName}</span>
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-gray-200">
                  <span className="text-xs font-medium text-subtle">Phone Number</span>
                  <span className="text-sm font-mono font-medium text-heading">{phoneNumber}</span>
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-gray-200">
                  <span className="text-xs font-medium text-subtle">Initiated By</span>
                  <span className="text-xs font-medium text-heading">{adminName}</span>
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-gray-200">
                  <span className="text-xs font-medium text-subtle">Tenant Context</span>
                  <span className="text-xs font-mono font-medium text-heading">{currentUser?.tenantSlug || 'Not Assigned'}</span>
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-gray-200">
                  <span className="text-xs font-medium text-subtle">Call Type</span>
                  <span className="inline-flex px-2 py-0.5 text-xs font-semibold rounded-md bg-purple-50 text-purple-700 border border-purple-200/60">
                    AGENTX DEMO
                  </span>
                </div>
                <div className="pt-1">
                  <span className="block text-xs font-medium text-subtle mb-1">Message / Context</span>
                  <p className="text-xs text-body bg-white border border-default rounded-lg p-2.5 max-h-24 overflow-y-auto whitespace-pre-wrap">
                    {message.trim() || <span className="text-subtle italic">None provided (default demo script)</span>}
                  </p>
                </div>
              </div>

              {/* Warning Notice */}
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-900 text-xs">
                <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">Live Outbound Call:</span> Clicking "Confirm & Call" will place an immediate live call to the client via ElevenLabs.
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-gray-50/80 border-t border-default flex items-center justify-between">
          {step === 'form' ? (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-sm font-medium text-body hover:text-heading transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleValidateForm}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-brand hover:bg-brand-hover rounded-lg transition-colors shadow-sm"
              >
                Review Call
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep('form')}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-body hover:text-heading transition-colors disabled:opacity-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Edit
              </button>
              <button
                type="button"
                onClick={handleInitiateCall}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-brand hover:bg-brand-hover rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Placing Call...
                  </>
                ) : (
                  <>
                    <PhoneCall className="h-4 w-4" />
                    Confirm & Call
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default DemoCallModal;
