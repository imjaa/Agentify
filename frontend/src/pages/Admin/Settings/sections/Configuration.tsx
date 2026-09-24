import { useEffect, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import * as adminConfigService from '@/services/adminConfigService';

const MIN_MINUTES = 1;
const MAX_MINUTES = 180;

const scopeBadgeClass =
  'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900';

const Configuration = () => {
  const [preMinutes, setPreMinutes] = useState('30');
  const [postMinutes, setPostMinutes] = useState('18');
  const [savedPre, setSavedPre] = useState(30);
  const [savedPost, setSavedPost] = useState(18);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const config = await adminConfigService.getPlatformConfig();
        if (cancelled) return;
        const pre = config.meetingCalls.preMeetingMinutes;
        const post = config.meetingCalls.postMeetingMinutes;
        setPreMinutes(String(pre));
        setPostMinutes(String(post));
        setSavedPre(pre);
        setSavedPost(post);
      } catch (err) {
        console.error('Failed to load platform config:', err);
        toast.error('Failed to load configuration');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const parseMinutes = (value: string, label: string): number | null => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < MIN_MINUTES || n > MAX_MINUTES) {
      toast.error(`${label} must be an integer between ${MIN_MINUTES} and ${MAX_MINUTES}`);
      return null;
    }
    return n;
  };

  const isDirty =
    Number(preMinutes) !== savedPre || Number(postMinutes) !== savedPost;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    const pre = parseMinutes(preMinutes, 'Pre-meeting minutes');
    const post = parseMinutes(postMinutes, 'Post-meeting minutes');
    if (pre === null || post === null) return;

    setSaving(true);
    try {
      const config = await adminConfigService.updateMeetingCallsConfig({
        preMeetingMinutes: pre,
        postMeetingMinutes: post,
      });
      setPreMinutes(String(config.meetingCalls.preMeetingMinutes));
      setPostMinutes(String(config.meetingCalls.postMeetingMinutes));
      setSavedPre(config.meetingCalls.preMeetingMinutes);
      setSavedPost(config.meetingCalls.postMeetingMinutes);
      toast.success('Meeting call timing saved');
    } catch (err) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to save configuration';
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="py-1 space-y-8">
      <div>
        <div className="flex items-center gap-2 flex-wrap">
          <h2 className="text-lg font-semibold text-foreground">Configuration</h2>
          <Badge
            variant="outline"
            className={cn('text-[10px] uppercase tracking-wide', scopeBadgeClass)}
          >
            Platform
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground mt-1">
          Platform-wide call timing and automation settings.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-3">
        <div className="flex flex-col space-y-1">
          <h3 className="font-semibold">Meeting Calls</h3>
          <p className="text-muted-foreground text-sm">
            When to trigger pre-meeting and post-meeting voice calls.
          </p>
        </div>

        <div className="lg:col-span-2">
          {loading ? (
            <div className="space-y-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-9 w-24" />
            </div>
          ) : (
            <form className="space-y-6" onSubmit={handleSubmit}>
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                <div className="flex flex-col items-start gap-2">
                  <Label htmlFor="pre-meeting-minutes">Minutes before meeting</Label>
                  <Input
                    id="pre-meeting-minutes"
                    type="number"
                    min={MIN_MINUTES}
                    max={MAX_MINUTES}
                    step={1}
                    value={preMinutes}
                    onChange={(e) => setPreMinutes(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Pre-call fires in the {preMinutes || '—'} minutes before start.
                  </p>
                </div>
                <div className="flex flex-col items-start gap-2">
                  <Label htmlFor="post-meeting-minutes">Minutes after meeting</Label>
                  <Input
                    id="post-meeting-minutes"
                    type="number"
                    min={MIN_MINUTES}
                    max={MAX_MINUTES}
                    step={1}
                    value={postMinutes}
                    onChange={(e) => setPostMinutes(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Post-call fires about {postMinutes || '—'} minutes after end.
                  </p>
                </div>
              </div>
              <Button type="submit" disabled={saving || !isDirty}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save
              </Button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
};

export default Configuration;
