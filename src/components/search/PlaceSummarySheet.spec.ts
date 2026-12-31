import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import PlaceSummarySheet from './PlaceSummarySheet.vue';

describe('PlaceSummarySheet', () => {
  it('affiche le nom, le complément, les coordonnées et émet close', async () => {
    const wrapper = mount(PlaceSummarySheet, {
      props: {
        place: {
          id: 'photon:N:10',
          label: 'Place Bellecour',
          subtitle: '69002 Lyon, France',
          lat: 45.75781,
          lon: 4.83202,
          type: 'square',
        },
      },
    });

    expect(wrapper.text()).toContain('Place Bellecour');
    expect(wrapper.text()).toContain('69002 Lyon, France');
    expect(wrapper.text()).toContain('45.75781, 4.83202');

    await wrapper.find('button[aria-label="Fermer la fiche du lieu"]').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('n’affiche pas « Coordonnées copiées » si le presse-papiers est indisponible', async () => {
    const originalClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });

    const wrapper = mount(PlaceSummarySheet, {
      props: {
        place: {
          id: 'photon:N:10',
          label: 'Place Bellecour',
          subtitle: null,
          lat: 45.75781,
          lon: 4.83202,
          type: 'square',
        },
      },
    });

    await wrapper.find('.copy-btn').trigger('click');
    expect(wrapper.find('.copy-btn').text()).toContain('Copier');
    expect(wrapper.find('.copy-btn').text()).not.toContain('copiées');

    Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true });
  });
});
