import { useCallback, useEffect, useState } from 'react';
import { BellRing, Check, Send, Smartphone } from 'lucide-react';
import { tr } from '../i18n';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function WebPushCard() {
  const supported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  const [subscribed, setSubscribed] = useState(false);
  const [deviceCount, setDeviceCount] = useState(0);
  const [busy, setBusy] = useState<'toggle' | 'test' | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/push/vapid-public-key', { credentials: 'same-origin' });
      if (r.ok) {
        const d = await r.json();
        setDeviceCount(Number(d.subscriptionCount || 0));
      }
      if (supported) {
        const reg = await navigator.serviceWorker.getRegistration('/sw.js');
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        setSubscribed(Boolean(sub));
      }
    } catch {
      // ignore
    }
  }, [supported]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const onEnable = async () => {
    if (!supported || busy) return;
    setBusy('toggle');
    setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        throw new Error(tr('通知权限未开启，请在系统设置中允许通知', 'Notification permission denied'));
      }
      const reg =
        (await navigator.serviceWorker.getRegistration('/sw.js')) ||
        (await navigator.serviceWorker.register('/sw.js'));
      await navigator.serviceWorker.ready;

      const keyRes = await fetch('/api/push/vapid-public-key', { credentials: 'same-origin' });
      const keyData = await keyRes.json();
      if (!keyRes.ok || !keyData.publicKey) {
        throw new Error(keyData.error || 'Failed to fetch VAPID public key');
      }

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyData.publicKey) as unknown as BufferSource,
      });

      const subRes = await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
      const subData = await subRes.json().catch(() => ({}));
      if (!subRes.ok) throw new Error(subData.error || `HTTP ${subRes.status}`);

      setSubscribed(true);
      setDeviceCount(Number(subData.subscriptionCount || 1));
      setMsg({
        kind: 'ok',
        text: tr('已开启原生 PWA 推送，锁屏也可收到审批与完成提醒', 'Native PWA push enabled'),
      });
    } catch (err) {
      setMsg({ kind: 'err', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const onDisable = async () => {
    if (!supported || busy) return;
    setBusy('toggle');
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe();
        await fetch('/api/push/unsubscribe', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        });
      }
      setSubscribed(false);
      await refreshStatus();
      setMsg({ kind: 'ok', text: tr('已关闭本机推送', 'Push disabled on this device') });
    } catch (err) {
      setMsg({ kind: 'err', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const onTest = async () => {
    if (busy) return;
    setBusy('test');
    setMsg(null);
    try {
      const r = await fetch('/api/push/test', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || tr('测试推送失败', 'Test push failed'));
      setMsg({
        kind: 'ok',
        text: tr(`已向 ${d.sent} 台设备发送测试推送`, `Sent test push to ${d.sent} device(s)`),
      });
    } catch (err) {
      setMsg({ kind: 'err', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-[12px] border border-white/[0.08] bg-[#0c0c0c] p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[13px] font-medium text-white">
            <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
            <span>{tr('原生手机 PWA 推送 (Web Push)', 'Native Phone PWA Push')}</span>
            {deviceCount > 0 && (
              <span className="rounded-full bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                {deviceCount} {tr('台设备', 'dev')}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-400">
            {supported
              ? tr(
                  '无需第三方 Webhook，通过 VAPID 直接推送到手机系统通知栏（iOS 需先“添加到主屏幕”）。',
                  'Direct VAPID push to phone notifications with no external relay (add to Home Screen on iOS).',
                )
              : tr(
                  '当前浏览器不支持 Web Push（iOS 请使用 Safari 并“添加到主屏幕”后打开）。',
                  'Web Push not supported in this browser context (on iOS, add to Home Screen first).',
                )}
          </p>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {supported && !subscribed && (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={onEnable}
            className="inline-flex items-center gap-1.5 rounded-[8px] bg-white px-3 py-1.5 text-[12px] font-medium text-black transition hover:bg-zinc-200 disabled:opacity-45"
          >
            <BellRing className="h-3.5 w-3.5" />
            <span>{busy === 'toggle' ? tr('开启中…', 'Enabling…') : tr('开启本机推送', 'Enable on This Device')}</span>
          </button>
        )}
        {supported && subscribed && (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={onDisable}
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-emerald-400/30 bg-emerald-400/10 px-3 py-1.5 text-[12px] font-medium text-emerald-300 transition hover:bg-emerald-400/15 disabled:opacity-45"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{busy === 'toggle' ? tr('关闭中…', 'Disabling…') : tr('本机已开启（点击关闭）', 'Enabled (Disable)')}</span>
          </button>
        )}
        {deviceCount > 0 && (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={onTest}
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/[0.1] bg-[#141414] px-2.5 py-1.5 text-[12px] text-zinc-300 transition hover:bg-white/[0.08] disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{busy === 'test' ? tr('发送中…', 'Sending…') : tr('测试推送', 'Test Push')}</span>
          </button>
        )}
      </div>

      {msg && (
        <div
          className={`mt-2 text-[11.5px] ${msg.kind === 'ok' ? 'text-emerald-400' : 'text-red-400'}`}
        >
          {msg.text}
        </div>
      )}
    </div>
  );
}
