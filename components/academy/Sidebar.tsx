'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FiChevronDown, FiLogOut, FiMenu, FiShield, FiX } from 'react-icons/fi';
import type { Destination, MenuItem } from '@/lib/academy-navigation';

const row = 'flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300';

export function Sidebar({ menu, current, signOut }: {
  menu: MenuItem[];
  current: { item: Destination; group: MenuItem };
  signOut: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const { item, group } = current;

  useEffect(() => {
    setExpanded(previous => ({ ...previous, [group.label]: true }));
    setOpen(false);
  }, [item.id, group.label]);

  useEffect(() => {
    if (!open) return;
    const drawer = dialog.current;
    const opener = trigger.current;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const close = () => setOpen(false);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    drawer.showModal();
    desktop.addEventListener('change', close);
    return () => {
      desktop.removeEventListener('change', close);
      document.body.style.overflow = overflow;
      drawer.close();
      opener?.focus({ preventScroll: true });
    };
  }, [open]);

  function content(prefix: string) {
    const mobile = prefix === 'mobile';
    function link(target: Destination, icon?: ReactNode) {
      const active = target.id === item.id;
      return <Link key={target.id} href={target.href} prefetch={false}
        aria-current={active ? 'page' : undefined}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          setOpen(false);
          if (active) {
            event.preventDefault();
            if (group.children.length) setExpanded(prev => ({ ...prev, [group.label]: true }));
          }
        }}
        className={row + ' min-w-0 flex-1 ' + (active
          ? 'bg-blue-600 text-white hover:bg-blue-600'
          : 'text-blue-50') + (icon ? '' : ' leading-tight')}>
        {icon}
        <span>{target.label}</span>
        {active && <span aria-hidden className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />}
      </Link>;
    }
    return <div className="flex h-full flex-col overflow-y-auto overscroll-contain bg-[#08254c] text-white [color-scheme:dark]">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <Image src="/brand/9ck-white-full-logo.png" alt="9jacodekids Academy" width={158} height={40}
          priority className="h-10 w-40 object-contain object-left" />
        {mobile && <button type="button" className={row} aria-label="Close navigation" onClick={() => setOpen(false)}>
          <FiX aria-hidden size={20} />
        </button>}
      </div>
      <nav aria-label="Main navigation" className="flex-1 space-y-1 px-3 pb-5">
        {menu.map(({ label, section, icon: Icon, link: target, children }, index) => {
          const id = prefix + '-' + label.replaceAll(' ', '-');
          const selected = group.label === label;
          const visible = expanded[label] ?? selected;
          const icon = <Icon aria-hidden className="h-[18px] w-[18px] shrink-0" />;
          return <div key={label}>
            {menu[index - 1]?.section !== section &&
              <p className="px-3 pb-1.5 pt-4 text-[10px] font-bold uppercase tracking-[0.16em] text-blue-200/80">{section}</p>}
            <div className="flex items-center gap-0.5">
              {target && link(target, icon)}
              {!!children.length && <button type="button" aria-expanded={visible} aria-controls={id}
                aria-label={target ? label + ' submenu' : undefined}
                onClick={() => setExpanded(prev => ({ ...prev, [label]: !visible }))}
                className={row + (target ? ' shrink-0' : ' w-full') + (selected && !target ? ' bg-white/10 text-white' : ' text-blue-50')}>
                {!target && <>{icon}{label}</>}
                <FiChevronDown aria-hidden className={'ml-auto h-4 w-4 text-blue-200 transition-transform ' + (visible ? 'rotate-180' : '')} />
              </button>}
            </div>
            {!!children.length && <div hidden={!visible} id={id} className="ml-5 mt-1 space-y-0.5 border-l border-blue-200/25 pl-2">
              {children.map(child => link(child))}
            </div>}
          </div>;
        })}
      </nav>
      <div className="border-t border-white/10 px-3 py-3 text-blue-50">
        <Link className={row} href="/account/security" prefetch={false} onClick={() => setOpen(false)}>
          <FiShield aria-hidden size={18} />Account Security
        </Link>
        <button type="button" className={row + ' w-full'} onClick={signOut}><FiLogOut aria-hidden size={18} />Sign Out</button>
      </div>
    </div>;
  }

  return <>
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{content('desktop')}</aside>
    <button ref={trigger} type="button" onClick={() => setOpen(true)} aria-label="Open navigation"
      aria-haspopup="dialog" aria-expanded={open} aria-controls="mobile-navigation"
      className="shrink-0 rounded-xl border border-slate-200 bg-white p-2.5 text-slate-700 shadow-sm lg:hidden">
      <FiMenu aria-hidden className="h-5 w-5" />
    </button>
    <dialog ref={dialog} id="mobile-navigation" aria-label="Academy navigation"
      onCancel={() => setOpen(false)} onClick={event => { if (event.target === event.currentTarget) setOpen(false); }}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-72 max-w-[92vw] bg-transparent p-0 text-left backdrop:bg-slate-950/60">
      {open && content('mobile')}
    </dialog>
  </>;
}
