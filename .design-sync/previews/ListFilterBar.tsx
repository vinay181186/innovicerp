import { ListFilterBar, SearchInput, Select } from '@innovic/web';

export const Filtered = () => (
  <ListFilterBar onClear={() => {}}>
    <SearchInput value="turning" placeholder="Search SO, item, JC…" />
    <Select options={['Stage: All', 'At Vendor', 'Incoming QC']} />
  </ListFilterBar>
);

export const NothingSet = () => (
  <ListFilterBar onClear={() => {}} clearDisabled>
    <SearchInput placeholder="Search SO, item, JC…" />
    <Select options={['Stage: All', 'At Vendor', 'Incoming QC']} />
  </ListFilterBar>
);
