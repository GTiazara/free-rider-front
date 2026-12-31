import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { fr } from '@/i18n/fr';
import type { GeocodingPlace } from '@/types/geo';
import AddressSearchBar from './AddressSearchBar.vue';

const samplePlace: GeocodingPlace = {
  id: 'photon:N:10',
  label: 'Place Bellecour',
  subtitle: '69002 Lyon, France',
  lat: 45.7578,
  lon: 4.832,
  type: 'square',
};

describe('AddressSearchBar', () => {
  it('affiche les suggestions et émet select au clic', async () => {
    const wrapper = mount(AddressSearchBar, {
      props: {
        query: 'Bellecour',
        status: 'results',
        results: [samplePlace],
        errorMessage: '',
        isOpen: true,
      },
    });

    expect(wrapper.text()).toContain('Place Bellecour');
    expect(wrapper.text()).toContain('69002 Lyon, France');
    expect(wrapper.text()).toContain('Place');

    await wrapper.find('.suggestion-item').trigger('click');
    expect(wrapper.emitted('select')).toEqual([[samplePlace]]);
  });

  it('affiche l’état vide en français', () => {
    const wrapper = mount(AddressSearchBar, {
      props: {
        query: 'xyzzy',
        status: 'empty',
        results: [],
        errorMessage: '',
        isOpen: true,
      },
    });

    expect(wrapper.text()).toContain(fr.search.empty);
  });

  it('affiche l’erreur avec le bouton Réessayer', async () => {
    const wrapper = mount(AddressSearchBar, {
      props: {
        query: 'Lyon',
        status: 'error',
        results: [],
        errorMessage: fr.search.errorNetwork,
        isOpen: true,
      },
    });

    expect(wrapper.text()).toContain(fr.search.errorNetwork);
    await wrapper.find('.dropdown-error button').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });
});
