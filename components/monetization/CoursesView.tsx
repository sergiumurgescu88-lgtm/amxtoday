'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  PlayCircle,
  Radio,
  Video,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import {
  StripeProductCheckoutModal,
  type ProductCheckoutTarget,
} from '@/components/monetization/StripeProductCheckoutModal';
import type {
  CourseLesson,
  CoursePlatformMode,
  CourseProduct,
  MonetizationOrderRecord,
} from '@/lib/monetizationCatalog';
import { cn } from '@/lib/utils';

interface CatalogResponse {
  courses: CourseProduct[];
  orders: MonetizationOrderRecord[];
  integrations?: {
    teachableConfigured?: boolean;
    thinkificConfigured?: boolean;
  };
}

const LMS_OPTIONS: Array<{
  id: CoursePlatformMode;
  label: string;
  desc: string;
}> = [
  {
    id: 'self-hosted',
    label: 'Self-Hosted Desk LMS',
    desc: 'Built-in video curriculum, PDF playbooks & live Q&A room',
  },
  {
    id: 'teachable',
    label: 'Teachable Sync',
    desc: 'Auto-enroll via Teachable school portal',
  },
  {
    id: 'thinkific',
    label: 'Thinkific Sync',
    desc: 'Auto-enroll via Thinkific academy',
  },
];

export function CoursesView() {
  const [courses, setCourses] = useState<CourseProduct[]>([]);
  const [orders, setOrders] = useState<MonetizationOrderRecord[]>([]);
  const [integrations, setIntegrations] = useState<
    CatalogResponse['integrations']
  >();
  const [lmsModeByCourse, setLmsModeByCourse] = useState<
    Record<string, CoursePlatformMode>
  >({});
  const [checkoutTarget, setCheckoutTarget] =
    useState<ProductCheckoutTarget | null>(null);
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null);
  const [activeLesson, setActiveLesson] = useState<CourseLesson | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/monetization/catalog');
      if (res.ok) {
        const json = (await res.json()) as CatalogResponse;
        setCourses(json.courses);
        setOrders(json.orders);
        setIntegrations(json.integrations);
      }
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const courseOrders = orders.filter((o) => o.category === 'course');

  const downloadPdfGuide = (course: CourseProduct) => {
    const lines = [
      `SERGIU MURGESCU: THE PROP FIRM NIGHTMARE | 96% FUNDING RATE`,
      `Course Study Guide: ${course.title}`,
      `========================================================`,
      course.tagline,
      ``,
      `Curriculum Modules:`,
      ...course.lessons.map(
        (l, idx) =>
          `${idx + 1}. [${l.format}] ${l.title} (${l.duration})\n   ${l.summary}`
      ),
      ``,
      `Live Q&A Cadence: ${course.liveQaCadence}`,
    ].join('\n');

    const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${course.slug}-study-guide.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const activeCourse = courses.find((c) => c.id === activeCourseId) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-[#1E2430] pb-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-[#B45309] dark:text-[#F7931A]">
            Sergiu Murgescu · PropPayouts BTC
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Institutional Trading Courses &amp; Academy
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Self-hosted HD video modules, downloadable PDF playbooks, and weekly Live Q&amp;A sessions with optional Teachable/Thinkific sync.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#242934] px-3 py-1.5">
            <GraduationCap className="h-3.5 w-3.5 text-[#D4AF37]" />
            Self-Hosted LMS Active
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#242934] px-3 py-1.5">
            Teachable {integrations?.teachableConfigured ? 'API Live' : 'Ready'}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#242934] px-3 py-1.5">
            Thinkific {integrations?.thinkificConfigured ? 'API Live' : 'Ready'}
          </span>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {courses.map((course) => {
          const selectedMode = lmsModeByCourse[course.id] ?? 'self-hosted';
          const ownedOrder = courseOrders.find((o) => o.itemId === course.id);

          return (
            <Card
              key={course.id}
              title={course.title}
              subtitle={course.liveQaCadence}
              action={
                <span className="font-mono text-lg font-bold tabular-nums text-[#D4AF37]">
                  ${course.priceUsd}
                </span>
              }
            >
              <div className="space-y-4 text-xs">
                <p className="leading-relaxed text-slate-600 dark:text-slate-300">
                  {course.tagline}
                </p>

                <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 dark:border-[#242934] bg-slate-50 dark:bg-[#131822] p-2.5 text-center font-mono">
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {course.videoCount}
                    </div>
                    <div className="text-[10px] text-slate-500">Videos</div>
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {course.pdfGuidesCount}
                    </div>
                    <div className="text-[10px] text-slate-500">PDF Guides</div>
                  </div>
                  <div>
                    <div className="text-sm font-bold text-emerald-500">
                      Live
                    </div>
                    <div className="text-[10px] text-slate-500">Q&amp;A</div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Syllabus Highlights
                  </div>
                  {course.lessons.map((lesson) => (
                    <div
                      key={lesson.id}
                      className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 dark:border-[#1E2430] px-2.5 py-2"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        {lesson.format === 'Video Lesson' && (
                          <Video className="h-3.5 w-3.5 text-[#D4AF37] shrink-0 mt-0.5" />
                        )}
                        {lesson.format === 'PDF Guide' && (
                          <FileText className="h-3.5 w-3.5 text-sky-500 shrink-0 mt-0.5" />
                        )}
                        {lesson.format === 'Live Q&A' && (
                          <Radio className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                        )}
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {lesson.title}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        {lesson.duration}
                      </span>
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1.5">
                    Delivery Platform
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {LMS_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setLmsModeByCourse((prev) => ({
                            ...prev,
                            [course.id]: opt.id,
                          }))
                        }
                        className={cn(
                          'rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors',
                          selectedMode === opt.id
                            ? 'border-[#F7931A] bg-[#F7931A]/15 text-[#B45309] dark:text-[#F7931A]'
                            : 'border-slate-200 dark:border-[#242934] text-slate-500'
                        )}
                      >
                        {opt.id === 'self-hosted'
                          ? 'Self-Hosted'
                          : opt.id === 'teachable'
                          ? 'Teachable'
                          : 'Thinkific'}
                      </button>
                    ))}
                  </div>
                </div>

                {ownedOrder ? (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-600 dark:text-emerald-400">
                      <span className="font-semibold">
                        Enrolled ({ownedOrder.lmsAccessMode ?? 'self-hosted'})
                      </span>
                      <span className="font-mono">
                        {ownedOrder.stripePaymentIntentId.slice(0, 14)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        className="flex-1"
                        leftIcon={<PlayCircle className="h-3.5 w-3.5" />}
                        onClick={() => {
                          setActiveCourseId(course.id);
                          setActiveLesson(course.lessons[0] ?? null);
                        }}
                      >
                        Open Player
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        leftIcon={<Download className="h-3.5 w-3.5" />}
                        onClick={() => downloadPdfGuide(course)}
                      >
                        Guide
                      </Button>
                    </div>
                    {ownedOrder.lmsExternalUrl && (
                      <a
                        href={ownedOrder.lmsExternalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[#D4AF37] hover:underline"
                      >
                        Launch {ownedOrder.lmsAccessMode} Portal
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="primary"
                    className="w-full"
                    leftIcon={<BookOpen className="h-3.5 w-3.5" />}
                    onClick={() =>
                      setCheckoutTarget({
                        category: 'course',
                        itemId: course.id,
                        itemName: course.title,
                        priceUsd: course.priceUsd,
                        subtitle: `${course.videoCount} videos · ${course.pdfGuidesCount} PDF guides · ${selectedMode}`,
                        lmsMode: selectedMode,
                      })
                    }
                  >
                    Enroll Now · ${course.priceUsd}
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {activeCourse && (
        <Card
          title={`Self-Hosted LMS Player — ${activeCourse.title}`}
          subtitle="Sergiu Murgescu · PropPayouts BTC"
          action={
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setActiveCourseId(null)}
            >
              Close Player
            </Button>
          }
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-[#242934] bg-[#0B0E14] p-6 text-white flex flex-col justify-between min-h-[240px]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono uppercase tracking-wider text-[#F7931A]">
                  {activeLesson?.format ?? 'Video Lesson'}
                </span>
                <span className="font-mono text-slate-400">
                  {activeLesson?.duration}
                </span>
              </div>
              <div className="my-6 text-center space-y-2">
                <PlayCircle className="h-12 w-12 text-[#F7931A] mx-auto" />
                <h3 className="text-base font-bold">{activeLesson?.title}</h3>
                <p className="text-xs text-slate-300 max-w-md mx-auto">
                  {activeLesson?.summary}
                </p>
              </div>
              <div className="flex items-center justify-between border-t border-white/10 pt-3 text-[11px] text-slate-400">
                <span>Instructor: Sergiu Murgescu</span>
                <button
                  type="button"
                  onClick={() => downloadPdfGuide(activeCourse)}
                  className="inline-flex items-center gap-1 text-[#F7931A] hover:underline"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Study Pack
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 space-y-2">
              {activeCourse.lessons.map((lesson) => (
                <button
                  key={lesson.id}
                  type="button"
                  onClick={() => setActiveLesson(lesson)}
                  className={cn(
                    'w-full text-left rounded-xl border p-3 transition-colors text-xs',
                    activeLesson?.id === lesson.id
                      ? 'border-[#F7931A] bg-[#F7931A]/10'
                      : 'border-slate-200 dark:border-[#242934] hover:border-slate-300 dark:hover:border-slate-600'
                  )}
                >
                  <div className="flex items-center justify-between gap-2 font-semibold text-slate-900 dark:text-white">
                    <span>{lesson.title}</span>
                    <span className="font-mono text-[11px] text-[#D4AF37]">
                      {lesson.duration}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {lesson.summary}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </Card>
      )}

      <StripeProductCheckoutModal
        target={checkoutTarget}
        onClose={() => setCheckoutTarget(null)}
        onPurchased={(result) => {
          const cat = result.catalog as CatalogResponse;
          if (cat?.courses) setCourses(cat.courses);
          if (cat?.orders) setOrders(cat.orders);
          setNotice(
            `Enrolled in ${result.order.itemName} (${result.order.lmsAccessMode ?? 'self-hosted'}) · Ref ${result.order.stripePaymentIntentId}.`
          );
          setActiveCourseId(result.order.itemId);
          const matched = (cat?.courses ?? courses).find(
            (c) => c.id === result.order.itemId
          );
          setActiveLesson(matched?.lessons[0] ?? null);
        }}
      />
    </div>
  );
}
