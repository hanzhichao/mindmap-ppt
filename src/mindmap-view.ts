import { ItemView, MarkdownRenderer, ViewStateResult, WorkspaceLeaf } from 'obsidian';
import type MindmapPPTPlugin from './main';

export const MINDMAP_VIEW_TYPE = 'mindmap-ppt-view';

interface MindmapNode {
	id: string;
	label: string;
	content: string;
	children: MindmapNode[];
	parent: MindmapNode | null;
	depth: number;
	image: string;
	preorderIndex: number;
}

interface NodeContent {
	root: HTMLElement;
	subtitle: HTMLElement;
	title: HTMLElement;
	imageWrap: HTMLButtonElement;
	image: HTMLImageElement;
}

interface NodeEntry {
	group: HTMLElement;
	content: NodeContent;
	removalTimer: number | null;
}

interface LinkEntry {
	path: SVGPathElement;
	removalTimer: number | null;
}

interface NodeModel {
	id: string;
	label: string;
	x: number;
	y: number;
	width: number;
	height: number;
	depth: number;
	preorderIndex: number;
	isPath: boolean;
	isActive: boolean;
	isComplete: boolean;
	image: string;
}

interface LinkModel {
	id: string;
	from: { x: number; y: number };
	fromWidth: number;
	to: { x: number; y: number };
	toWidth: number;
	isPathLink: boolean;
}

interface VisibleModel {
	nodes: NodeModel[];
	links: LinkModel[];
	baseline: number;
	isEnd?: boolean;
}

interface Viewport {
	x: number;
	y: number;
	width: number;
	height: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const LAYOUT = {
	minNodeWidth: 146,
	minNodeHeight: 57,
	pathGap: 99,
	rowGap: 75,
	stagePaddingX: 114,
	stagePaddingY: 72,
	centerBaseline: 520,
	cameraTargetCenterBand: 0.4,
};

const WHEEL_NAV = { threshold: 72, idleResetMs: 180 };
const SWIPE_NAV = { intentDistance: 10, minDistance: 56, dominanceRatio: 1.25 };

export class MindmapView extends ItemView {
	private plugin: MindmapPPTPlugin;
	private markdown = '';
	private noteTitle = 'Mindmap PPT';
	private sourcePath = '';

	// Render state
	private activeIndex = 0;
	private treeRoot: MindmapNode | null = null;
	private preorder: MindmapNode[] = [];
	private idToNode: Map<string, MindmapNode> = new Map();
	private renderedNodes: Map<string, NodeEntry> = new Map();
	private renderedLinks: Map<string, LinkEntry> = new Map();
	private cameraTargetIndex: number | null = null;
	private currentNodeMetrics: Map<string, { width: number; height: number }> = new Map();
	private cameraZoom = 1.0;
	private activeScale = 1.5;
	private wheelDeltaBuffer = 0;
	private wheelNavigationTimer: number | null = null;
	private swipeStart: { x: number; y: number; isVerticalSwipe: boolean } | null = null;
	private slidePhase: 'expanded' | 'thumbnail' = 'expanded';

	// DOM refs
	private mindmapEl!: HTMLElement;
	private mapLayerEl!: HTMLElement;
	private linkLayerEl!: SVGSVGElement;
	private nodeLayerEl!: HTMLElement;
	private deckSubtitleEl!: HTMLElement;
	private deckTitleEl!: HTMLElement;
	private counterEl!: HTMLElement;
	private controlsEl!: HTMLElement;
	private controlsBodyEl!: HTMLElement;
	private controlsToggleEl!: HTMLButtonElement;
	private nodeSliderEl!: HTMLInputElement;
	private zoomSliderEl!: HTMLInputElement;
	private zoomValueEl!: HTMLElement;
	private activeScaleSliderEl!: HTMLInputElement;
	private activeScaleValueEl!: HTMLElement;
	private nextNodePreviewEl!: HTMLElement;
	private nextNodeSubtitleEl!: HTMLElement;
	private nextNodeTitleEl!: HTMLElement;
	private imageViewerOverlay!: HTMLElement;
	private imageViewerImg!: HTMLImageElement;
	private slideCardEl!: HTMLElement;
	private slideCardEyebrowEl!: HTMLElement;
	private slideCardTitleEl!: HTMLElement;
	private slideCardBodyEl!: HTMLElement;

	// Bound handlers for cleanup
	private readonly boundKeydown: (e: KeyboardEvent) => void;
	private readonly boundWheel: (e: WheelEvent) => void;
	private readonly boundResize: () => void;

	constructor(leaf: WorkspaceLeaf, plugin: MindmapPPTPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.cameraZoom = plugin.settings.defaultZoom / 100;
		this.activeScale = plugin.settings.defaultActiveScale / 100;

		this.boundKeydown = this.handleKeydown.bind(this);
		this.boundWheel = this.handleWheel.bind(this);
		this.boundResize = () => this.render();
	}

	getViewType(): string { return MINDMAP_VIEW_TYPE; }
	getDisplayText(): string { return this.noteTitle; }
	getIcon(): string { return 'presentation'; }

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = state as Record<string, unknown>;
		if (typeof s.markdown === 'string') this.markdown = s.markdown;
		if (typeof s.title === 'string') this.noteTitle = s.title;
		if (typeof s.sourcePath === 'string') this.sourcePath = s.sourcePath;
		if (this.mindmapEl) {
			this.resetAndRender();
		}
		await super.setState(state, result);
	}

	async onOpen(): Promise<void> {
		this.buildHTML();
		this.setupEventListeners();
		this.resetAndRender();
	}

	async onClose(): Promise<void> {
		window.removeEventListener('keydown', this.boundKeydown);
		window.removeEventListener('wheel', this.boundWheel);
		window.removeEventListener('resize', this.boundResize);
	}

	// ---- DOM construction ----

	private buildHTML(): void {
		const content = this.contentEl;
		content.empty();
		content.addClass('mindmap-ppt-container');

		const shell = content.createEl('main', { cls: 'app-shell' });
		const frame = shell.createEl('section', { cls: 'presentation-frame' });

		// Mindmap canvas
		this.mindmapEl = frame.createEl('div', { cls: '' });
		this.mindmapEl.id = 'mm-mindmap';
		this.mindmapEl.setAttribute('role', 'img');
		this.mindmapEl.setAttribute('aria-label', 'Animated mindmap presentation');

		this.mapLayerEl = this.mindmapEl.createEl('div', { cls: 'map-layer' });
		this.mapLayerEl.id = 'mm-mapLayer';

		this.linkLayerEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		this.linkLayerEl.classList.add('link-layer');
		this.linkLayerEl.id = 'mm-linkLayer';
		this.linkLayerEl.setAttribute('aria-hidden', 'true');
		this.mapLayerEl.appendChild(this.linkLayerEl);

		this.nodeLayerEl = this.mapLayerEl.createEl('div', { cls: 'node-layer' });
		this.nodeLayerEl.id = 'mm-nodeLayer';

		// Floating UI overlay
		const floatingUi = frame.createEl('section', { cls: 'floating-ui' });
		floatingUi.setAttribute('aria-label', 'Presentation controls');

		// Title panel
		const titlePanel = floatingUi.createEl('div', { cls: 'title-panel glass-panel' });
		this.deckSubtitleEl = titlePanel.createEl('p', { cls: 'eyebrow', text: 'Markdown mindmap' });
		this.deckSubtitleEl.id = 'mm-deckSubtitle';
		this.deckTitleEl = titlePanel.createEl('h1', { text: '' });
		this.deckTitleEl.id = 'mm-deckTitle';

		// Controls panel
		this.controlsEl = floatingUi.createEl('div', { cls: 'controls glass-panel' });
		this.controlsEl.setAttribute('aria-label', '节点演示操作区');

		this.controlsToggleEl = this.controlsEl.createEl('button', { cls: 'controls-toggle' });
		this.controlsToggleEl.id = 'mm-controlsToggle';
		this.controlsToggleEl.type = 'button';
		this.controlsToggleEl.setAttribute('aria-expanded', 'false');
		this.controlsToggleEl.setAttribute('aria-controls', 'mm-controlsBody');
		this.controlsToggleEl.setAttribute('aria-label', '展开控制面板');
		this.controlsToggleEl.title = '展开控制面板';
		this.controlsToggleEl.createEl('span', { text: '+' }).setAttribute('aria-hidden', 'true');

		this.controlsBodyEl = this.controlsEl.createEl('div', { cls: 'control-main' });
		this.controlsBodyEl.id = 'mm-controlsBody';

		// Node scrubber
		const scrubberLabel = this.controlsBodyEl.createEl('label', { cls: 'node-scrubber' });
		scrubberLabel.setAttribute('for', 'mm-nodeSlider');
		this.nodeSliderEl = scrubberLabel.createEl('input');
		this.nodeSliderEl.id = 'mm-nodeSlider';
		this.nodeSliderEl.type = 'range';
		this.nodeSliderEl.min = '0';
		this.nodeSliderEl.max = '0';
		this.nodeSliderEl.value = '0';
		this.nodeSliderEl.setAttribute('aria-label', '快速定位节点');
		this.counterEl = scrubberLabel.createEl('span', { cls: 'counter', text: '1 / 1' });
		this.counterEl.id = 'mm-counter';

		// Node readout
		const readout = this.controlsBodyEl.createEl('div', { cls: 'node-readout' });
		readout.setAttribute('aria-live', 'polite');

		const readoutCard = readout.createEl('div', { cls: 'readout-card' });
		const readoutIcon = readoutCard.createEl('div', { cls: 'readout-icon' });
		readoutIcon.setAttribute('aria-hidden', 'true');
		const nextGrid = readoutIcon.createEl('span', { cls: 'letter-grid' });
		['N', 'E', 'X', 'T'].forEach(l => nextGrid.createEl('span', { text: l }));

		this.nextNodePreviewEl = readoutCard.createEl('div', { cls: 'node-content has-subtitle' });
		this.nextNodePreviewEl.id = 'mm-nextNodePreview';
		this.nextNodeSubtitleEl = this.nextNodePreviewEl.createEl('span', { cls: 'node-subtitle', text: '即将进入' });
		this.nextNodeSubtitleEl.id = 'mm-nextNodeSubtitle';
		this.nextNodeTitleEl = this.nextNodePreviewEl.createEl('span', { cls: 'node-title', text: '' });
		this.nextNodeTitleEl.id = 'mm-nextNodeTitle';

		// Zoom control
		const zoomControl = readout.createEl('div', { cls: 'zoom-control' });
		zoomControl.setAttribute('aria-label', '缩放设置');
		const zoomIcon = zoomControl.createEl('span', { cls: 'zoom-icon' });
		zoomIcon.setAttribute('aria-hidden', 'true');
		const zoomGrid = zoomIcon.createEl('span', { cls: 'letter-grid' });
		['Z', 'O', 'O', 'M'].forEach(l => zoomGrid.createEl('span', { text: l }));

		const zoomFields = zoomControl.createEl('div', { cls: 'zoom-fields' });

		const zoomRow = zoomFields.createEl('label', { cls: 'zoom-row' });
		zoomRow.setAttribute('for', 'mm-zoomSlider');
		this.zoomSliderEl = zoomRow.createEl('input');
		this.zoomSliderEl.id = 'mm-zoomSlider';
		this.zoomSliderEl.type = 'range';
		this.zoomSliderEl.min = '70';
		this.zoomSliderEl.max = '140';
		this.zoomSliderEl.value = String(Math.round(this.cameraZoom * 100));
		this.zoomSliderEl.setAttribute('aria-label', '调整整体大小');
		this.zoomValueEl = zoomRow.createEl('strong', { text: `${Math.round(this.cameraZoom * 100)}%` });
		this.zoomValueEl.id = 'mm-zoomValue';

		const scaleRow = zoomFields.createEl('label', { cls: 'zoom-row' });
		scaleRow.setAttribute('for', 'mm-activeScaleSlider');
		this.activeScaleSliderEl = scaleRow.createEl('input');
		this.activeScaleSliderEl.id = 'mm-activeScaleSlider';
		this.activeScaleSliderEl.type = 'range';
		this.activeScaleSliderEl.min = '100';
		this.activeScaleSliderEl.max = '200';
		this.activeScaleSliderEl.step = '5';
		this.activeScaleSliderEl.value = String(Math.round(this.activeScale * 100));
		this.activeScaleSliderEl.setAttribute('aria-label', '调整选中节点放大倍率');
		this.activeScaleValueEl = scaleRow.createEl('strong', { text: `${this.activeScale.toFixed(2)}x` });
		this.activeScaleValueEl.id = 'mm-activeScaleValue';

		this.controlsBodyEl.createEl('p', {
			cls: 'control-hint',
			text: 'Navigate: ↑ ↓ • page up / page down • scroll or swipe',
		});

		// Start controls collapsed
		this.controlsEl.classList.add('collapsed');
		this.controlsBodyEl.inert = true;
		this.controlsBodyEl.setAttribute('aria-hidden', 'true');

		this.buildImageViewer(content);
		this.buildSlideCard(frame);
	}

	private buildSlideCard(container: HTMLElement): void {
		this.slideCardEl = container.createEl('div', { cls: 'mm-slide-card is-empty' });

		const header = this.slideCardEl.createEl('div', { cls: 'mm-slide-header' });
		this.slideCardEyebrowEl = header.createEl('p', { cls: 'mm-slide-eyebrow' });
		this.slideCardTitleEl = header.createEl('h2', { cls: 'mm-slide-title' });

		this.slideCardBodyEl = this.slideCardEl.createEl('div', { cls: 'mm-slide-body' });
	}

	private buildImageViewer(container: HTMLElement): void {
		this.imageViewerOverlay = container.createEl('div', { cls: 'mm-image-viewer' });
		this.imageViewerOverlay.setAttribute('aria-hidden', 'true');

		const frame = this.imageViewerOverlay.createEl('div', { cls: 'mm-image-viewer-frame' });
		frame.setAttribute('role', 'dialog');
		frame.setAttribute('aria-modal', 'true');
		frame.setAttribute('aria-label', '插图大图预览，点击任意位置关闭');

		this.imageViewerImg = frame.createEl('img', { cls: 'mm-image-viewer-img' });
		this.imageViewerOverlay.addEventListener('click', () => this.closeImageViewer());
	}

	private setupEventListeners(): void {
		this.controlsToggleEl.addEventListener('click', () => {
			const isCollapsed = this.controlsEl.classList.toggle('collapsed');
			this.controlsBodyEl.inert = isCollapsed;
			this.controlsBodyEl.setAttribute('aria-hidden', String(isCollapsed));
			this.controlsToggleEl.setAttribute('aria-expanded', String(!isCollapsed));
			this.controlsToggleEl.setAttribute('aria-label', isCollapsed ? '展开控制面板' : '收起控制面板');
			this.controlsToggleEl.title = isCollapsed ? '展开控制面板' : '收起控制面板';
			this.controlsToggleEl.querySelector('span')!.textContent = isCollapsed ? '+' : '−';
		});

		this.nodeSliderEl.addEventListener('input', (e) => {
			this.setActiveIndex(Number((e.target as HTMLInputElement).value));
		});

		this.zoomSliderEl.addEventListener('input', (e) => {
			this.cameraZoom = Number((e.target as HTMLInputElement).value) / 100;
			this.render();
		});

		this.activeScaleSliderEl.addEventListener('input', (e) => {
			this.activeScale = Number((e.target as HTMLInputElement).value) / 100;
			this.render();
		});

		window.addEventListener('keydown', this.boundKeydown);
		window.addEventListener('wheel', this.boundWheel, { passive: false });
		window.addEventListener('resize', this.boundResize);

		this.mindmapEl.addEventListener('touchstart', (e) => this.handleTouchStart(e), { passive: true });
		this.mindmapEl.addEventListener('touchmove', (e) => this.handleTouchMove(e), { passive: false });
		this.mindmapEl.addEventListener('touchend', (e) => this.handleTouchEnd(e), { passive: false });
		this.mindmapEl.addEventListener('touchcancel', () => this.resetSwipeStart());
	}

	// ---- Image viewer ----

	private isImageViewerOpen(): boolean {
		return this.imageViewerOverlay.classList.contains('open');
	}

	private openImageViewer(src: string, alt: string): void {
		this.imageViewerImg.src = src;
		this.imageViewerImg.alt = alt;
		this.imageViewerOverlay.classList.add('open');
		this.imageViewerOverlay.setAttribute('aria-hidden', 'false');
	}

	private closeImageViewer(): void {
		this.imageViewerOverlay.classList.remove('open');
		this.imageViewerOverlay.setAttribute('aria-hidden', 'true');
	}

	// ---- Lifecycle ----

	private resetAndRender(): void {
		this.activeIndex = 0;
		this.slidePhase = 'expanded';
		this.renderedNodes.clear();
		this.renderedLinks.clear();
		this.cameraTargetIndex = null;
		this.nodeLayerEl.empty();
		this.linkLayerEl.innerHTML = '';

		if (!this.markdown.trim()) {
			this.deckTitleEl.textContent = 'No content';
			this.slideCardEl.classList.add('is-empty');
			return;
		}

		this.treeRoot = this.parseMarkdownTree(this.markdown);
		if (!this.treeRoot) {
			this.deckTitleEl.textContent = 'Could not parse mindmap — add a Markdown list.';
			return;
		}

		this.assignTreeMetadata(this.treeRoot);
		this.preorder = this.collectPreorder(this.treeRoot);
		this.idToNode = new Map(this.preorder.map((n) => [n.id, n]));
		this.nodeSliderEl.max = String(this.preorder.length);
		this.updateDeckHeading(this.treeRoot.label);
		this.render();
	}

	// ---- Input handlers ----

	private handleKeydown(event: KeyboardEvent): void {
		if (this.isImageViewerOpen()) {
			if (event.key === 'Escape') {
				event.preventDefault();
				this.closeImageViewer();
			}
			return;
		}

		const stepByKey: Record<string, number> = {
			ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1,
		};
		const step = stepByKey[event.key];
		if (step !== undefined) {
			event.preventDefault();
			this.navigateSlide(step);
		}
	}

	private handleWheel(event: WheelEvent): void {
		if (this.isImageViewerOpen() || event.ctrlKey || event.metaKey) return;

		const deltaY = this.normalizeWheelDeltaY(event);
		if (Math.abs(deltaY) < 1) return;

		event.preventDefault();

		if (this.wheelDeltaBuffer !== 0 && Math.sign(this.wheelDeltaBuffer) !== Math.sign(deltaY)) {
			this.wheelDeltaBuffer = 0;
		}
		this.wheelDeltaBuffer += deltaY;
		const step = Math.trunc(this.wheelDeltaBuffer / WHEEL_NAV.threshold);
		if (step === 0) {
			this.scheduleWheelBufferReset();
			return;
		}

		this.navigateSlide(Math.sign(step));
		this.wheelDeltaBuffer -= step * WHEEL_NAV.threshold;
		this.scheduleWheelBufferReset();
	}

	private scheduleWheelBufferReset(): void {
		if (this.wheelNavigationTimer !== null) window.clearTimeout(this.wheelNavigationTimer);
		this.wheelNavigationTimer = window.setTimeout(() => {
			this.wheelDeltaBuffer = 0;
		}, WHEEL_NAV.idleResetMs);
	}

	private normalizeWheelDeltaY(event: WheelEvent): number {
		if (event.deltaMode === 1) return event.deltaY * 16;
		if (event.deltaMode === 2) return event.deltaY * this.getViewportSize().height;
		return event.deltaY;
	}

	private handleTouchStart(event: TouchEvent): void {
		if (this.isImageViewerOpen() || event.touches.length !== 1) {
			this.resetSwipeStart();
			return;
		}
		const touch = event.touches[0]!;
		this.swipeStart = { x: touch.clientX, y: touch.clientY, isVerticalSwipe: false };
	}

	private handleTouchMove(event: TouchEvent): void {
		if (!this.swipeStart || event.touches.length !== 1) return;
		const touch = event.touches[0]!;
		const dx = touch.clientX - this.swipeStart.x;
		const dy = touch.clientY - this.swipeStart.y;
		const isVerticalIntent =
			Math.abs(dy) >= SWIPE_NAV.intentDistance &&
			Math.abs(dy) > Math.abs(dx) * SWIPE_NAV.dominanceRatio;
		if (this.swipeStart.isVerticalSwipe || isVerticalIntent) {
			this.swipeStart.isVerticalSwipe = true;
			event.preventDefault();
		}
	}

	private handleTouchEnd(event: TouchEvent): void {
		if (!this.swipeStart || event.changedTouches.length === 0) {
			this.resetSwipeStart();
			return;
		}
		const touch = event.changedTouches[0]!;
		const dx = touch.clientX - this.swipeStart.x;
		const dy = touch.clientY - this.swipeStart.y;
		const isVerticalSwipe =
			this.swipeStart.isVerticalSwipe &&
			Math.abs(dy) >= SWIPE_NAV.minDistance &&
			Math.abs(dy) > Math.abs(dx) * SWIPE_NAV.dominanceRatio;
		if (isVerticalSwipe) {
			event.preventDefault();
			this.navigateSlide(dy < 0 ? 1 : -1);
		}
		this.resetSwipeStart();
	}

	private resetSwipeStart(): void {
		this.swipeStart = null;
	}

	// ---- Tree parsing ----

	private parseMarkdownTree(markdown: string): MindmapNode | null {
		const rawLines = markdown.split('\n');

		// Strip YAML frontmatter
		let startLine = 0;
		if (rawLines[0]?.trim() === '---') {
			const fmEnd = rawLines.findIndex((l, i) => i > 0 && l.trim() === '---');
			if (fmEnd > 0) startLine = fmEnd + 1;
		}
		const lines = rawLines.slice(startLine);

		const hasHeadings = lines.some((l) => /^#{1,6}\s/.test(l));
		if (hasHeadings) {
			return this.parseHeadingTree(lines);
		}
		return this.parseListTree(lines.filter((l) => l.trim()));
	}

	private parseHeadingTree(lines: string[]): MindmapNode | null {
		let nextId = 0;
		const stack: Array<{ node: MindmapNode; level: number }> = [];
		let parsedRoot: MindmapNode | null = null;
		let currentNode: MindmapNode | null = null;
		const contentLines: string[] = [];
		let inCodeBlock = false;

		const makeNode = (label: string, depth: number): MindmapNode => ({
			id: `node-${nextId++}`,
			label,
			content: '',
			children: [],
			parent: null,
			depth,
			image: '',
			preorderIndex: 0,
		});

		const flushContent = (): void => {
			if (currentNode) {
				currentNode.content = contentLines.join('\n').trim();
			}
			contentLines.length = 0;
		};

		const h1Count = lines.filter((l) => /^#\s/.test(l)).length;
		if (h1Count !== 1) {
			parsedRoot = makeNode(this.noteTitle, 0);
			stack.push({ node: parsedRoot, level: 0 });
			currentNode = parsedRoot;
		}

		for (const line of lines) {
			// Toggle code-fence state — lines inside fences are never headings
			if (/^```/.test(line.trim())) {
				inCodeBlock = !inCodeBlock;
				contentLines.push(line);
				continue;
			}

			if (inCodeBlock) {
				contentLines.push(line);
				continue;
			}

			const m = line.match(/^(#{1,6})\s+(.+)$/);
			if (!m) {
				// Skip horizontal rules (--- *** ___)
				if (!inCodeBlock && /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
					continue;
				}
				contentLines.push(line);
				continue;
			}

			// New heading: flush accumulated content to the previous node
			flushContent();

			const level = m[1]!.length;
			while (stack.length > 0 && stack[stack.length - 1]!.level >= level) {
				stack.pop();
			}

			const depth = stack.length;
			const node = makeNode(m[2]!.trim(), depth);
			currentNode = node;

			if (stack.length === 0) {
				parsedRoot = node;
			} else {
				const parent = stack[stack.length - 1]!.node;
				node.parent = parent;
				parent.children.push(node);
			}

			stack.push({ node, level });
		}

		flushContent();
		return parsedRoot;
	}

	private parseListTree(lines: string[]): MindmapNode | null {
		const stack: Array<{ node: MindmapNode; indent: number }> = [];
		let nextId = 0;
		let parsedRoot: MindmapNode | null = null;

		lines.forEach((line) => {
			const itemMatch = line.match(/^(\s*)-\s+(.+)$/);
			if (!itemMatch) {
				const continuationMatch = line.match(/^(\s+)(\S.*)$/);
				if (continuationMatch && stack.length > 0) {
					const indent = continuationMatch[1]!.replace(/\t/g, '    ').length;
					const continuationParent = this.findContinuationParent(stack, indent);
					const continuationText = continuationMatch[2]!.trim();
					if (continuationParent) {
						if (continuationText.startsWith('@image ')) {
							continuationParent.image = continuationText.slice('@image '.length).trim();
							return;
						}
						continuationParent.label = `${continuationParent.label}\n${continuationText}`;
					}
				}
				return;
			}

			const indent = itemMatch[1]!.replace(/\t/g, '    ').length;
			while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) {
				stack.pop();
			}

			const depth = stack.length;
			const node: MindmapNode = {
				id: `node-${nextId++}`,
				label: itemMatch[2]!.trim(),
				content: '',
				children: [],
				parent: null,
				depth,
				image: '',
				preorderIndex: 0,
			};

			if (depth === 0) {
				parsedRoot = node;
			} else {
				const parent = stack[depth - 1]!.node;
				node.parent = parent;
				parent.children.push(node);
			}

			stack.push({ node, indent });
		});

		return parsedRoot;
	}

	private findContinuationParent(
		stack: Array<{ node: MindmapNode; indent: number }>,
		indent: number,
	): MindmapNode | null {
		for (let i = stack.length - 1; i >= 0; i--) {
			if (stack[i]!.indent <= indent) return stack[i]!.node;
		}
		return stack[stack.length - 1]?.node ?? null;
	}

	private assignTreeMetadata(treeRoot: MindmapNode): void {
		this.collectPreorder(treeRoot).forEach((node, index) => {
			node.preorderIndex = index;
		});
	}

	private collectPreorder(node: MindmapNode, list: MindmapNode[] = []): MindmapNode[] {
		list.push(node);
		node.children.forEach((child) => this.collectPreorder(child, list));
		return list;
	}

	// ---- Render pipeline ----

	private navigateSlide(delta: number): void {
		if (!this.treeRoot) return;
		const total = this.preorder.length;

		if (delta > 0) {
			if (this.slidePhase === 'expanded') {
				const cur = this.preorder[this.activeIndex];
				if (cur?.content) {
					// Has content: collapse to thumbnail first
					this.slidePhase = 'thumbnail';
				} else {
					// No content: skip to next node thumbnail
					const next = this.activeIndex + 1;
					if (next <= total) {
						this.activeIndex = next;
						this.slidePhase = 'thumbnail';
					}
				}
			} else {
				// From thumbnail: advance to next node
				const next = this.activeIndex + 1;
				if (next <= total) {
					this.activeIndex = next;
					const nextNode = this.preorder[this.activeIndex];
					this.slidePhase = nextNode?.content ? 'expanded' : 'thumbnail';
				}
			}
		} else {
			if (this.slidePhase === 'thumbnail') {
				const cur = this.preorder[this.activeIndex];
				if (cur?.content) {
					// Go back to expanded of same node
					this.slidePhase = 'expanded';
				} else {
					// Skip back: go to previous node expanded
					const prev = this.activeIndex - 1;
					if (prev >= 0) {
						this.activeIndex = prev;
					}
					this.slidePhase = 'expanded';
				}
			} else {
				// Go to previous node
				const prev = this.activeIndex - 1;
				if (prev >= 0) {
					this.activeIndex = prev;
				}
				this.slidePhase = 'expanded';
			}
		}

		this.cameraTargetIndex = null;
		this.render();
	}

	private setActiveIndex(index: number): void {
		this.activeIndex = Math.max(0, Math.min(index, this.preorder.length));
		this.slidePhase = 'expanded';
		this.cameraTargetIndex = null;
		this.render();
	}

	private render(): void {
		if (!this.treeRoot) return;
		const activeNode = this.preorder[this.activeIndex] ?? null;
		this.currentNodeMetrics = this.measureAllNodes(this.preorder, activeNode);
		const model = activeNode ? this.buildVisibleModel(activeNode) : this.buildEndModel();
		const viewport = this.computeViewport(model, this.cameraTargetIndex);

		this.syncLinks(model.links);
		this.syncNodes(model.nodes, activeNode);
		this.positionMapLayer(viewport, model);
		this.updateControls();
		void this.renderSlideCard(activeNode);
	}

	private measureAllNodes(
		nodes: MindmapNode[],
		activeNode: MindmapNode | null,
	): Map<string, { width: number; height: number }> {
		const measurer = document.createElement('div');
		measurer.className = 'node-measurer';
		document.body.appendChild(measurer);

		const metrics = new Map<string, { width: number; height: number }>();
		nodes.forEach((node) => {
			const content = this.createNodeContent();
			this.updateNodeContent(content, node, node.id === activeNode?.id);
			measurer.appendChild(content.root);

			const rect = content.root.getBoundingClientRect();
			metrics.set(node.id, {
				width: Math.max(LAYOUT.minNodeWidth, Math.ceil(rect.width)),
				height: Math.max(LAYOUT.minNodeHeight, Math.ceil(rect.height)),
			});
			content.root.remove();
		});

		measurer.remove();
		return metrics;
	}

	private getNodeMetric(node: MindmapNode): { width: number; height: number } {
		return this.currentNodeMetrics.get(node.id) ?? {
			width: LAYOUT.minNodeWidth,
			height: LAYOUT.minNodeHeight,
		};
	}

	// ---- Model builders ----

	private buildEndModel(): VisibleModel {
		const visibleIds = new Set(this.preorder.map((n) => n.id));
		const positions = new Map<string, { x: number; y: number }>();
		const nodes: NodeModel[] = [];
		const links: LinkModel[] = [];
		const rootMetric = this.getNodeMetric(this.treeRoot!);

		this.placeSubtree(this.treeRoot!, visibleIds, positions, {
			x: LAYOUT.stagePaddingX + rootMetric.width / 2,
			y: LAYOUT.centerBaseline,
		});

		visibleIds.forEach((id) => {
			const node = this.idToNode.get(id)!;
			const position = positions.get(id);
			if (!position) return;

			nodes.push({
				id,
				label: node.label,
				x: position.x,
				y: position.y,
				width: this.getNodeMetric(node).width,
				height: this.getNodeMetric(node).height,
				depth: node.depth,
				preorderIndex: node.preorderIndex,
				isPath: false,
				isActive: false,
				isComplete: false,
				image: node.image,
			});

			if (node.parent && positions.has(node.parent.id)) {
				const parentMetric = this.getNodeMetric(node.parent);
				const nodeMetric = this.getNodeMetric(node);
				links.push({
					id: `${node.parent.id}->${node.id}`,
					from: positions.get(node.parent.id)!,
					fromWidth: parentMetric.width,
					to: position,
					toWidth: nodeMetric.width,
					isPathLink: false,
				});
			}
		});

		return { nodes, links, baseline: LAYOUT.centerBaseline, isEnd: true };
	}

	private buildVisibleModel(activeNode: MindmapNode): VisibleModel {
		const path = this.pathToRoot(activeNode);
		const pathIds = new Set(path.map((n) => n.id));
		const visibleIds = new Set(this.preorder.slice(0, this.activeIndex + 1).map((n) => n.id));
		const positions = new Map<string, { x: number; y: number }>();
		const nodes: NodeModel[] = [];
		const links: LinkModel[] = [];
		const completedSubtrees: Array<{ child: MindmapNode; depthIndex: number; height: number }> = [];

		path.forEach((node, depthIndex) => {
			node.children
				.filter((child) => visibleIds.has(child.id) && !pathIds.has(child.id))
				.forEach((child) => {
					completedSubtrees.push({
						child,
						depthIndex,
						height: this.measureSubtree(child, visibleIds).height,
					});
				});
		});

		const completedHeight =
			completedSubtrees.reduce((t, s) => t + s.height, 0) +
			Math.max(0, completedSubtrees.length - 1) * LAYOUT.rowGap;
		const baseline = LAYOUT.centerBaseline;
		let pathCursorX = LAYOUT.stagePaddingX;

		path.forEach((node) => {
			const metric = this.getNodeMetric(node);
			positions.set(node.id, { x: pathCursorX + metric.width / 2, y: baseline });
			pathCursorX += metric.width + LAYOUT.pathGap;
		});

		let cursorY = baseline - LAYOUT.rowGap - completedHeight;
		completedSubtrees.forEach((subtree) => {
			const pathNode = path[subtree.depthIndex]!;
			const parentPosition = positions.get(pathNode.id)!;
			const parentMetric = this.getNodeMetric(pathNode);
			const childMetric = this.getNodeMetric(subtree.child);
			this.placeSubtree(subtree.child, visibleIds, positions, {
				x: parentPosition.x + parentMetric.width / 2 + LAYOUT.pathGap + childMetric.width / 2,
				y: cursorY + subtree.height / 2,
			});
			cursorY += subtree.height + LAYOUT.rowGap;
		});

		visibleIds.forEach((id) => {
			const node = this.idToNode.get(id)!;
			const position = positions.get(id);
			if (!position) return;

			const isPath = pathIds.has(id);
			nodes.push({
				id,
				label: node.label,
				x: position.x,
				y: position.y,
				width: this.getNodeMetric(node).width,
				height: this.getNodeMetric(node).height,
				depth: node.depth,
				preorderIndex: node.preorderIndex,
				isPath,
				isActive: node.id === activeNode.id,
				isComplete: !isPath,
				image: node.image,
			});

			if (node.parent && positions.has(node.parent.id)) {
				const parentMetric = this.getNodeMetric(node.parent);
				const nodeMetric = this.getNodeMetric(node);
				links.push({
					id: `${node.parent.id}->${node.id}`,
					from: positions.get(node.parent.id)!,
					fromWidth: parentMetric.width,
					to: position,
					toWidth: nodeMetric.width,
					isPathLink: pathIds.has(node.parent.id) && pathIds.has(node.id),
				});
			}
		});

		return { nodes, links, baseline };
	}

	private pathToRoot(node: MindmapNode): MindmapNode[] {
		const path: MindmapNode[] = [];
		let current: MindmapNode | null = node;
		while (current) {
			path.unshift(current);
			current = current.parent;
		}
		return path;
	}

	private measureSubtree(node: MindmapNode, visibleIds: Set<string>): { height: number } {
		const visibleChildren = node.children.filter((c) => visibleIds.has(c.id));
		const metric = this.getNodeMetric(node);
		if (visibleChildren.length === 0) return { height: metric.height };

		const childHeights = visibleChildren.map((c) => this.measureSubtree(c, visibleIds).height);
		return {
			height: Math.max(
				metric.height,
				childHeights.reduce((t, h) => t + h, 0) + (childHeights.length - 1) * LAYOUT.rowGap,
			),
		};
	}

	private placeSubtree(
		node: MindmapNode,
		visibleIds: Set<string>,
		positions: Map<string, { x: number; y: number }>,
		anchor: { x: number; y: number },
	): void {
		const visibleChildren = node.children.filter((c) => visibleIds.has(c.id));
		positions.set(node.id, { x: anchor.x, y: anchor.y });

		if (visibleChildren.length === 0) return;

		const childMeasures = visibleChildren.map((child) => ({
			child,
			height: this.measureSubtree(child, visibleIds).height,
		}));
		const totalHeight =
			childMeasures.reduce((t, item) => t + item.height, 0) +
			(childMeasures.length - 1) * LAYOUT.rowGap;

		let childCursor = anchor.y - totalHeight / 2;
		childMeasures.forEach(({ child, height }) => {
			const childY = childCursor + height / 2;
			const nodeMetric = this.getNodeMetric(node);
			const childMetric = this.getNodeMetric(child);
			this.placeSubtree(child, visibleIds, positions, {
				x: anchor.x + nodeMetric.width / 2 + LAYOUT.pathGap + childMetric.width / 2,
				y: childY,
			});
			childCursor += height + LAYOUT.rowGap;
		});
	}

	// ---- Viewport ----

	private computeViewport(model: VisibleModel, targetIndex: number | null = null): Viewport {
		const viewportSize = this.getViewportSize();
		const logicalViewport = {
			width: viewportSize.width / this.cameraZoom,
			height: viewportSize.height / this.cameraZoom,
		};

		if (model.nodes.length === 0) {
			return { x: 0, y: 0, ...logicalViewport };
		}

		if (model.isEnd) {
			return this.computeEndViewport(model, logicalViewport, targetIndex);
		}

		const pathNodes = model.nodes.filter((n) => n.isPath);
		const pathMinX = Math.min(...pathNodes.map((n) => n.x - n.width / 2));
		const pathMaxX = Math.max(...pathNodes.map((n) => n.x + n.width / 2));
		const pathCenterX = (pathMinX + pathMaxX) / 2;
		const activeNode = model.nodes.find((n) => n.isActive);
		const targetNode =
			targetIndex === null
				? activeNode
				: (model.nodes.find((n) => n.preorderIndex === targetIndex) ?? activeNode);

		let viewportX = pathCenterX - logicalViewport.width / 2;
		let viewportY = model.baseline - logicalViewport.height / 2;

		if (targetNode) {
			viewportX = this.keepNodeInCenterBand(viewportX, logicalViewport.width, targetNode.x, LAYOUT.cameraTargetCenterBand);
			viewportY = this.keepNodeInCenterBand(viewportY, logicalViewport.height, targetNode.y, LAYOUT.cameraTargetCenterBand);
		}

		return { x: viewportX, y: viewportY, ...logicalViewport };
	}

	private computeEndViewport(
		model: VisibleModel,
		logicalViewport: { width: number; height: number },
		targetIndex: number | null = null,
	): Viewport {
		const bounds = this.computeModelBounds(model.nodes);
		const graphCenterX = (bounds.minX + bounds.maxX) / 2;
		const graphCenterY = (bounds.minY + bounds.maxY) / 2;
		const targetNode = model.nodes.find((n) => n.preorderIndex === targetIndex);
		let viewportX = graphCenterX - logicalViewport.width / 2;
		let viewportY = graphCenterY - logicalViewport.height / 2;

		if (targetNode) {
			viewportX = this.keepNodeInCenterBand(viewportX, logicalViewport.width, targetNode.x, LAYOUT.cameraTargetCenterBand);
			viewportY = this.keepNodeInCenterBand(viewportY, logicalViewport.height, targetNode.y, LAYOUT.cameraTargetCenterBand);
		}

		return { x: viewportX, y: viewportY, ...logicalViewport };
	}

	private computeModelBounds(nodes: NodeModel[]): { minX: number; maxX: number; minY: number; maxY: number } {
		return nodes.reduce(
			(b, n) => ({
				minX: Math.min(b.minX, n.x - n.width / 2),
				maxX: Math.max(b.maxX, n.x + n.width / 2),
				minY: Math.min(b.minY, n.y - n.height / 2),
				maxY: Math.max(b.maxY, n.y + n.height / 2),
			}),
			{ minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
		);
	}

	private keepNodeInCenterBand(
		viewportStart: number,
		viewportSize: number,
		nodeCenter: number,
		centerBandRatio: number,
	): number {
		const bandPadding = (viewportSize * (1 - centerBandRatio)) / 2;
		const bandStart = viewportStart + bandPadding;
		const bandEnd = viewportStart + viewportSize - bandPadding;
		if (nodeCenter < bandStart) return nodeCenter - bandPadding;
		if (nodeCenter > bandEnd) return nodeCenter - viewportSize + bandPadding;
		return viewportStart;
	}

	private positionMapLayer(viewport: Viewport, model: VisibleModel): void {
		const canvas = this.computeCanvasSize(model, viewport);
		this.mapLayerEl.style.width = `${canvas.width}px`;
		this.mapLayerEl.style.height = `${canvas.height}px`;
		this.linkLayerEl.setAttribute('viewBox', `0 0 ${canvas.width} ${canvas.height}`);
		this.mapLayerEl.style.transform = `scale(${this.cameraZoom}) translate(${-viewport.x}px, ${-viewport.y}px)`;
	}

	private computeCanvasSize(model: VisibleModel, viewport: Viewport): { width: number; height: number } {
		const maxNodeRight = model.nodes.reduce((m, n) => Math.max(m, n.x + n.width / 2), 0);
		const maxNodeBottom = model.nodes.reduce((m, n) => Math.max(m, n.y + n.height / 2), 0);
		return {
			width: Math.max(viewport.x + viewport.width, maxNodeRight + LAYOUT.stagePaddingX),
			height: Math.max(viewport.y + viewport.height, maxNodeBottom + LAYOUT.stagePaddingY),
		};
	}

	private getViewportSize(): { width: number; height: number } {
		return {
			width: Math.max(1, this.mindmapEl.clientWidth),
			height: Math.max(1, this.mindmapEl.clientHeight),
		};
	}

	// ---- DOM sync ----

	private syncNodes(nodes: NodeModel[], activeNode: MindmapNode | null): void {
		const liveIds = new Set(nodes.map((n) => n.id));

		this.renderedNodes.forEach((entry, id) => {
			if (!liveIds.has(id)) {
				entry.group.classList.add('leaving');
				if (entry.removalTimer) window.clearTimeout(entry.removalTimer);
				entry.removalTimer = window.setTimeout(() => {
					entry.group.remove();
					this.renderedNodes.delete(id);
				}, 220);
				return;
			}
			if (entry.removalTimer) {
				window.clearTimeout(entry.removalTimer);
				entry.removalTimer = null;
				entry.group.classList.remove('leaving');
			}
		});

		nodes
			.sort((a, b) => a.preorderIndex - b.preorderIndex)
			.forEach((node) => {
				let entry = this.renderedNodes.get(node.id);
				if (!entry) {
					entry = this.createNodeElement(node);
					this.renderedNodes.set(node.id, entry);
					this.nodeLayerEl.appendChild(entry.group);
				}

				entry.group.classList.toggle('active', node.isActive);
				entry.group.classList.toggle('path-node', node.isPath);
				entry.group.classList.toggle('complete-node', node.isComplete);
				entry.group.classList.toggle('camera-target', node.preorderIndex === this.cameraTargetIndex);
				entry.group.dataset.nodeId = node.id;

				if (activeNode && node.id === activeNode.id) {
					entry.group.setAttribute('aria-current', 'true');
				} else {
					entry.group.removeAttribute('aria-current');
				}
				entry.group.setAttribute('aria-label', `查看 ${this.formatInlineLabel(node.label)} 的视角`);
				entry.group.style.width = `${node.width}px`;
				entry.group.style.height = `${node.height}px`;
				entry.group.style.transform = `translate(${node.x - node.width / 2}px, ${node.y - node.height / 2}px)`;
				this.updateNodeContent(entry.content, this.idToNode.get(node.id)!, node.isActive);
			});
	}

	private createNodeElement(node: NodeModel): NodeEntry {
		const group = document.createElement('div');
		group.classList.add('mind-node', 'entering');
		group.setAttribute('role', 'button');
		group.setAttribute('tabindex', '0');
		group.addEventListener('click', () => this.focusCameraOnNode(node.id));
		group.addEventListener('keydown', (event) => {
			if (event.key === 'Enter' || event.key === ' ') {
				event.preventDefault();
				this.focusCameraOnNode(node.id);
			}
		});

		const content = this.createNodeContent();
		const treeNode = this.idToNode.get(node.id);
		if (treeNode) this.updateNodeContent(content, treeNode, node.preorderIndex === this.activeIndex);
		group.append(content.root);

		requestAnimationFrame(() => {
			requestAnimationFrame(() => group.classList.remove('entering'));
		});

		return { group, content, removalTimer: null };
	}

	private focusCameraOnNode(nodeId: string): void {
		const node = this.idToNode.get(nodeId);
		if (!node) return;
		this.cameraTargetIndex = node.preorderIndex === this.activeIndex ? null : node.preorderIndex;
		this.render();
	}

	private createNodeContent(): NodeContent {
		const root = document.createElement('div');
		root.classList.add('node-content');

		const subtitle = document.createElement('span');
		subtitle.classList.add('node-subtitle');

		const title = document.createElement('span');
		title.classList.add('node-title');

		const imageWrap = document.createElement('button');
		imageWrap.type = 'button';
		imageWrap.classList.add('node-image');
		imageWrap.addEventListener('click', (event) => {
			event.stopPropagation();
			const src = imageWrap.dataset.previewSrc;
			if (src) this.openImageViewer(src, imageWrap.dataset.previewAlt || '节点插图');
		});
		imageWrap.addEventListener('keydown', (event) => event.stopPropagation());

		const image = document.createElement('img');
		imageWrap.appendChild(image);
		root.append(subtitle, title, imageWrap);

		return { root, subtitle, title, imageWrap, image };
	}

	private updateNodeContent(content: NodeContent, node: MindmapNode, isActive: boolean): void {
		const parts = node.label.split('\n');
		const subtitle = parts[0] ?? '';
		const titleLines = parts.slice(1);
		const title = titleLines.length > 0 ? titleLines.join(' / ') : subtitle;

		content.root.classList.toggle('has-subtitle', titleLines.length > 0);
		content.root.classList.toggle('has-node-image', Boolean(node.image));
		content.root.classList.toggle('image-expanded', Boolean(node.image) && isActive);
		content.subtitle.textContent = subtitle;
		content.title.textContent = title;

		if (node.image) {
			if (content.image.getAttribute('src') !== node.image) content.image.src = node.image;
			content.image.alt = `${this.formatInlineLabel(node.label)} 插图`;
			content.imageWrap.disabled = false;
			content.imageWrap.dataset.previewSrc = node.image;
			content.imageWrap.dataset.previewAlt = content.image.alt;
			content.imageWrap.setAttribute('aria-label', `放大查看 ${content.image.alt}`);
		} else {
			content.image.removeAttribute('src');
			content.image.alt = '';
			content.imageWrap.disabled = true;
			delete content.imageWrap.dataset.previewSrc;
			delete content.imageWrap.dataset.previewAlt;
			content.imageWrap.removeAttribute('aria-label');
		}
	}

	private syncLinks(links: LinkModel[]): void {
		const liveIds = new Set(links.map((l) => l.id));

		this.renderedLinks.forEach((entry, id) => {
			if (!liveIds.has(id)) {
				entry.path.classList.add('leaving');
				if (entry.removalTimer) window.clearTimeout(entry.removalTimer);
				entry.removalTimer = window.setTimeout(() => {
					entry.path.remove();
					this.renderedLinks.delete(id);
				}, 220);
				return;
			}
			if (entry.removalTimer) {
				window.clearTimeout(entry.removalTimer);
				entry.removalTimer = null;
				entry.path.classList.remove('leaving');
			}
		});

		links.forEach((link) => {
			let entry = this.renderedLinks.get(link.id);
			if (!entry) {
				const path = document.createElementNS(SVG_NS, 'path');
				path.classList.add('mind-link', 'entering');
				path.setAttribute('pathLength', '1');
				entry = { path, removalTimer: null };
				this.renderedLinks.set(link.id, entry);
				this.linkLayerEl.appendChild(path);
				window.setTimeout(() => path.classList.remove('entering'), 980);
			}
			entry.path.classList.toggle('path-link', link.isPathLink);
			entry.path.setAttribute('d', this.linkPath(link));
		});
	}

	private linkPath(link: LinkModel): string {
		const startX = link.from.x + link.fromWidth / 2;
		const startY = link.from.y;
		const endX = link.to.x - link.toWidth / 2;
		const endY = link.to.y;
		const midX = startX + Math.max(36, (endX - startX) * 0.5);
		return `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`;
	}

	// ---- Controls ----

	private updateControls(): void {
		const nextNode = this.preorder[this.activeIndex + 1];
		const endIndex = this.preorder.length;
		const isEnd = this.activeIndex === endIndex;
		const sliderProgress = endIndex === 0 ? 0 : (this.activeIndex / endIndex) * 100;
		const label = this.getNextStepLabel(nextNode, isEnd);

		this.counterEl.textContent = `${this.activeIndex + 1} / ${endIndex + 1}`;
		this.nodeSliderEl.value = String(this.activeIndex);
		this.nodeSliderEl.style.setProperty('--slider-progress', `${sliderProgress}%`);
		this.zoomSliderEl.value = String(Math.round(this.cameraZoom * 100));
		this.zoomValueEl.textContent = `${Math.round(this.cameraZoom * 100)}%`;
		this.activeScaleSliderEl.value = String(Math.round(this.activeScale * 100));
		this.activeScaleValueEl.textContent = `${this.activeScale.toFixed(2)}x`;
		this.nodeLayerEl.style.setProperty('--active-node-scale', this.activeScale.toFixed(2));
		this.nextNodePreviewEl.classList.toggle('has-subtitle', label.hasSubtitle);
		this.nextNodeSubtitleEl.textContent = label.subtitle;
		this.nextNodeTitleEl.textContent = label.title;
	}

	private getNextStepLabel(
		nextNode: MindmapNode | undefined,
		isEnd: boolean,
	): { hasSubtitle: boolean; subtitle: string; title: string } {
		if (isEnd) return { hasSubtitle: true, subtitle: '当前', title: '结束总览' };
		if (nextNode) return this.splitLabel(nextNode.label);
		return { hasSubtitle: true, subtitle: '下一步', title: '结束总览' };
	}

	private updateDeckHeading(label: string): void {
		const heading = this.splitLabel(label);
		this.deckSubtitleEl.textContent = heading.subtitle;
		this.deckTitleEl.textContent = heading.title;
	}

	private formatInlineLabel(label: string): string {
		return label.replace(/\s*\n\s*/g, ' / ');
	}

	private splitLabel(label: string): { hasSubtitle: boolean; subtitle: string; title: string } {
		const parts = label.split('\n');
		const subtitle = parts[0] ?? '';
		const titleLines = parts.slice(1);
		const hasSubtitle = titleLines.length > 0;
		return {
			hasSubtitle,
			subtitle,
			title: hasSubtitle ? titleLines.join('\n') : subtitle,
		};
	}

	private extractFirstImage(content: string): string | null {
		if (!content) return null;
		// Obsidian wiki-link images: ![[file]] or ![[file|alt]]
		const wikiMatch = content.match(/!\[\[([^\]|]+?)(?:\|[^\]]*)?]]/);
		if (wikiMatch?.[1]) {
			const file = this.app.metadataCache.getFirstLinkpathDest(
				wikiMatch[1].trim(),
				this.sourcePath,
			);
			if (file) return this.app.vault.getResourcePath(file);
		}
		// Standard markdown: ![alt](src)
		const mdMatch = content.match(/!\[[^\]]*]\(([^)]+)\)/);
		return mdMatch?.[1] ?? null;
	}

	private async renderSlideCard(node: MindmapNode | null): Promise<void> {
		if (!node) {
			this.slideCardEl.classList.add('is-empty');
			return;
		}
		const label = this.splitLabel(node.label);
		this.slideCardEyebrowEl.textContent = label.hasSubtitle ? label.subtitle : '';
		this.slideCardEyebrowEl.classList.toggle('hidden', !label.hasSubtitle);
		this.slideCardTitleEl.textContent = label.title;

		const isThumbnail = this.slidePhase === 'thumbnail';
		this.slideCardEl.classList.toggle('is-thumbnail', isThumbnail);

		this.slideCardBodyEl.empty();

		if (isThumbnail) {
			// Thumbnail: show first image only
			const src = this.extractFirstImage(node.content);
			if (src) {
				const img = this.slideCardBodyEl.createEl('img', { cls: 'mm-slide-thumb-img' });
				img.src = src;
				img.alt = label.title;
				this.slideCardBodyEl.classList.remove('is-empty');
			} else {
				this.slideCardBodyEl.classList.add('is-empty');
			}
		} else {
			// Expanded: full content
			if (node.content) {
				await MarkdownRenderer.render(
					this.app,
					node.content,
					this.slideCardBodyEl,
					this.sourcePath,
					this,
				);
				this.slideCardBodyEl.classList.remove('is-empty');
			} else {
				this.slideCardBodyEl.classList.add('is-empty');
			}
		}

		this.slideCardEl.classList.remove('is-empty');
	}
}
