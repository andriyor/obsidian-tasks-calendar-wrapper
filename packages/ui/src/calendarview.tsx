import * as React from "react";
import { createPortal } from "react-dom";
import {
	calendarDay,
	copy,
	dayKey,
	hasAnyTag,
	monthGrid,
	resolveTasks,
	taskRowModel,
	TaskStatus,
	type DayKey,
	type ResolvedTask,
	type Task,
} from "@tasks-calendar-wrapper/core";
import { TaskItemEventHandlersContext, useHost } from "./contexts";
import type { TimelineOptions } from "./timeline/Timeline";

type CalendarViewProps = Readonly<{
	userOptions: TimelineOptions;
	tasks: readonly Task[];
	/** A click on a day, outside its tasks. */
	onOpenDay: (day: DayKey) => void;
}>;
/** The day under the pointer, and where its cell is, for its hover card. */
type Hover = { day: DayKey; rect: DOMRect; doc: Document };

const CARD_WIDTH = 320;
const MONTH_FORMAT = "MMMM YYYY";
const WEEKDAY_FORMAT = "ddd";

/** Link syntax shown as its text, e.g. [[Note|label]] as "label". */
const plainText = (text: string) =>
	text.replace(/\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_, target: string, label: string) => label || target);

/** The palette colour of the task's first tag that has one. */
const tagColor = (task: Task, palette: TimelineOptions["tagColorPalette"]) =>
	task.tags.map((tag) => palette[tag]).find(Boolean);

/** A month grid of the tasks the timeline shows, each on the day calendarDay picks for it. */
export function CalendarView({ userOptions, tasks, onOpenDay }: CalendarViewProps) {
	const host = useHost();
	const handlers = React.useContext(TaskItemEventHandlersContext);
	const { moment } = host;
	/** The month shown, as the key of its first day. */
	const [monthKey, setMonthKey] = React.useState(() => dayKey(host.now().clone().startOf("month")));
	/** The tags of the colour palette picked in the header; tasks with any of them are shown, all when none are. */
	const [picked, setPicked] = React.useState<ReadonlySet<string>>(new Set());
	const [hover, setHover] = React.useState<Hover>();

	// Resolved and grouped once per task list and options, not on every month change.
	const byDay = React.useMemo(() => {
		const byDay = new Map<DayKey, ResolvedTask[]>();
		for (const resolved of resolveTasks(tasks, userOptions, { now: host.now(), moment }).shown) {
			const day = calendarDay(resolved);
			if (day) byDay.set(day, [...(byDay.get(day) ?? []), resolved]);
		}
		return byDay;
	}, [tasks, userOptions, host]);

	const showMonth = (offset: number | undefined) => {
		const month = offset === undefined ? host.now().clone() : moment(monthKey).add(offset, "month");
		setMonthKey(dayKey(month.startOf("month")));
	};
	const togglePicked = (tag: string) =>
		setPicked((picked) => {
			const next = new Set(picked);
			if (!next.delete(tag)) next.add(tag);
			return next;
		});
	/** The row the timeline would show for the task, which the writer checks the note's line against. */
	const rowModel = (resolved: ResolvedTask) => {
		const { dateFormat, hideTags, tagColorPalette, useBuiltinStyle } = userOptions;
		return taskRowModel(
			resolved,
			{ dateFormat, hideTags, tagPalette: tagColorPalette, useBuiltinStyle },
			{ now: host.now(), moment, warn: (message, error) => console.warn(message, error) },
		);
	};

	const month = moment(monthKey);
	const today = dayKey(host.now());
	const grid = monthGrid(month);
	return (
		<div className="tcw-calendar">
			<div className="tcw-calendar-header">
				<button onClick={() => showMonth(-1)} aria-label={copy.calendar.previousMonth}>
					{copy.calendar.previousGlyph}
				</button>
				<button onClick={() => showMonth(undefined)}>{copy.calendar.today}</button>
				<button onClick={() => showMonth(1)} aria-label={copy.calendar.nextMonth}>
					{copy.calendar.nextGlyph}
				</button>
				<span className="tcw-calendar-title">{month.format(MONTH_FORMAT)}</span>
				<span className="tcw-calendar-tags">
					{Object.entries(userOptions.tagColorPalette).map(([tag, color]) => (
						<button
							key={tag}
							className="tcw-calendar-tag"
							style={{ "--tag-color": color } as React.CSSProperties}
							aria-pressed={picked.has(tag)}
							onClick={() => togglePicked(tag)}
						>
							{tag}
						</button>
					))}
				</span>
			</div>
			<div className="tcw-calendar-grid">
				{grid[0].map((day) => (
					<div className="tcw-calendar-weekday" key={"weekday-" + day}>
						{moment(day).format(WEEKDAY_FORMAT)}
					</div>
				))}
				{grid.flat().map((day) => (
					<div
						key={day}
						className={
							"tcw-calendar-day" +
							(day.slice(0, 7) === monthKey.slice(0, 7) ? "" : " other-month") +
							(day === today ? " today" : "")
						}
						onMouseEnter={(e) =>
							setHover({
								day,
								rect: e.currentTarget.getBoundingClientRect(),
								doc: e.currentTarget.ownerDocument,
							})
						}
						onMouseLeave={() => setHover(undefined)}
						onClick={(e) => {
							if (!(e.target as Element).closest(".tcw-calendar-task")) onOpenDay(day);
						}}
					>
						<div className="tcw-calendar-date">{moment(day).date()}</div>
						{(byDay.get(day) ?? [])
							.filter((resolved) => hasAnyTag(resolved, picked))
							.map((resolved) => {
								const { task, status, visual } = resolved;
								return (
									<div
										key={task.id}
										className={"tcw-calendar-task " + status}
										style={
											{
												"--tag-color": tagColor(task, userOptions.tagColorPalette),
											} as React.CSSProperties
										}
									>
										<input
											type="checkbox"
											checked={status === TaskStatus.done}
											onClick={(e) =>
												void handlers.handleCompleteTask(rowModel(resolved), e.nativeEvent)
											}
											readOnly
										/>
										<span onClick={() => handlers.handleOpenFile(task.path, task.position)}>
											{plainText(visual)}
										</span>
									</div>
								);
							})}
					</div>
				))}
			</div>
			{hover && <HoverCard hover={hover} byDay={byDay} picked={picked} userOptions={userOptions} />}
		</div>
	);
}

/** A larger card of the day under the pointer: each of its tasks with its whole text and tags. */
function HoverCard({
	hover,
	byDay,
	picked,
	userOptions,
}: {
	hover: Hover;
	byDay: Map<DayKey, ResolvedTask[]>;
	picked: ReadonlySet<string>;
	userOptions: TimelineOptions;
}) {
	const { moment } = useHost();
	const { day, rect, doc } = hover;
	const tasks = (byDay.get(day) ?? []).filter((resolved) => hasAnyTag(resolved, picked));
	if (tasks.length === 0) return null;
	const { dateFormat, tagColorPalette } = userOptions;
	const win = doc.defaultView ?? window;
	// Beside the day, on the side with room; level with its top, or its bottom in the lower half of the window.
	const right = rect.right + CARD_WIDTH + 8 <= win.innerWidth;
	const below = rect.top > win.innerHeight / 2;
	return createPortal(
		<div
			className="tcw-calendar-card"
			style={
				{
					"--tcw-calendar-card-left": right ? `${rect.right + 4}px` : "auto",
					"--tcw-calendar-card-right": right ? "auto" : `${win.innerWidth - rect.left + 4}px`,
					"--tcw-calendar-card-top": below ? "auto" : `${rect.top}px`,
					"--tcw-calendar-card-bottom": below ? `${win.innerHeight - rect.bottom}px` : "auto",
					"--tcw-calendar-card-width": `${CARD_WIDTH}px`,
				} as React.CSSProperties
			}
		>
			<div className="tcw-calendar-card-title">{moment(day).format(dateFormat)}</div>
			{tasks.map(({ task, status, visual }) => (
				<div
					key={task.id}
					className={"tcw-calendar-task " + status}
					style={{ "--tag-color": tagColor(task, tagColorPalette) } as React.CSSProperties}
				>
					<span>
						{status === TaskStatus.done ? copy.calendar.doneMark : copy.calendar.todoMark}
						{plainText(visual)}
					</span>
					{task.tags.length > 0 && (
						<div className="tcw-calendar-card-tags">
							{[...new Set(task.tags)].map((tag) => (
								<span key={tag} style={{ "--tag-color": tagColorPalette[tag] } as React.CSSProperties}>
									{tag}
								</span>
							))}
						</div>
					)}
				</div>
			))}
		</div>,
		doc.body,
	);
}
