import * as React from 'react';

import { AppModelos } from '../src/apps/modelos/AppModelos';

import { withNextJSPerPageLayout } from '~/common/layout/withLayout';


export default withNextJSPerPageLayout({ type: 'optima' }, () => <AppModelos />);
