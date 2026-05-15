import { App, PluginSettingTab, Setting } from 'obsidian';
import type MindmapPPTPlugin from './main';

export interface MindmapPPTSettings {
	defaultZoom: number;
	defaultActiveScale: number;
}

export const DEFAULT_SETTINGS: MindmapPPTSettings = {
	defaultZoom: 100,
	defaultActiveScale: 150,
};

export class MindmapPPTSettingTab extends PluginSettingTab {
	plugin: MindmapPPTPlugin;

	constructor(app: App, plugin: MindmapPPTPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Default zoom level')
			.setDesc('Overall canvas zoom (70–140)')
			.addSlider(slider =>
				slider
					.setLimits(70, 140, 1)
					.setValue(this.plugin.settings.defaultZoom)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.defaultZoom = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Default active node scale')
			.setDesc('Scale multiplier for the currently active node (100–200)')
			.addSlider(slider =>
				slider
					.setLimits(100, 200, 5)
					.setValue(this.plugin.settings.defaultActiveScale)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.defaultActiveScale = value;
						await this.plugin.saveSettings();
					})
			);
	}
}
