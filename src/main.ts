import { MarkdownView, Notice, Plugin } from 'obsidian';
import { DEFAULT_SETTINGS, MindmapPPTSettingTab, MindmapPPTSettings } from './settings';
import { MINDMAP_VIEW_TYPE, MindmapView } from './mindmap-view';

export default class MindmapPPTPlugin extends Plugin {
	settings: MindmapPPTSettings;

	async onload() {
		await this.loadSettings();

		this.registerView(MINDMAP_VIEW_TYPE, (leaf) => new MindmapView(leaf, this));

		this.addRibbonIcon('presentation', 'Open as mindmap PPT', () => {
			void this.openMindmapView();
		});

		this.addCommand({
			id: 'open',
			name: 'Open as presentation',
			callback: () => {
				void this.openMindmapView();
			},
		});

		this.addSettingTab(new MindmapPPTSettingTab(this.app, this));
	}

	onunload() {}

	async openMindmapView() {
		const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!activeView) {
			new Notice('Open a Markdown file first.');
			return;
		}

		const content = activeView.getViewData();
		const title = activeView.file?.basename ?? 'Mindmap PPT';

		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.setViewState({
			type: MINDMAP_VIEW_TYPE,
			active: true,
			state: { markdown: content, title, sourcePath: activeView.file?.path ?? '' },
		});
		await this.app.workspace.revealLeaf(leaf);
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<MindmapPPTSettings>);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}
